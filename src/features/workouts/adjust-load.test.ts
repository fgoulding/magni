import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import type { WorkoutSet } from "@/components/workout-card-utils";

const auth = vi.hoisted(() => ({ userId: 0 }));
vi.mock("@/lib/auth", () => ({
  UnauthorizedError: class UnauthorizedError extends Error {},
  requireUser: async () => ({ id: auth.userId }), getSettingNumber: () => 2.5,
}));

let db: (typeof import("@/lib/db"))["db"];
let route: typeof import("@/app/api/sessions/[sessionId]/adjust-load/route");
let owner: number;
let other: number;
let directory: string;
beforeAll(async () => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), "magni-adjust-"));
  vi.stubEnv("DB_PATH", path.join(directory, "workouts.sqlite"));
  db = (await import("@/lib/db")).db;
  route = await import("@/app/api/sessions/[sessionId]/adjust-load/route");
  const user = db.prepare("INSERT INTO users(email,password_hash) VALUES (?,'hash')");
  owner = Number(user.run("adjust@example.test").lastInsertRowid);
  other = Number(user.run("other@example.test").lastInsertRowid);
});
afterAll(() => { db?.close(); fs.rmSync(directory, { recursive: true, force: true }); vi.unstubAllEnvs(); });

type Session = { id: number; revision: number; sets: WorkoutSet[] };
const request = (body: object, method = "POST") => new Request("http://localhost/api/workout", { method, body: JSON.stringify(body) });
async function fixture(warmup = false) {
  auth.userId = owner;
  const { createBlankDocument, createExercise } = await import("@/features/program-editor/document");
  const { saveEditorDraft, activateEditorDraft } = await import("@/features/program-editor/repository");
  const startRoute = await import("@/app/api/programs/[id]/sessions/route");
  const sessionRoute = await import("@/app/api/sessions/[sessionId]/route");
  const setRoute = await import("@/app/api/sessions/[sessionId]/sets/route");
  const completeRoute = await import("@/app/api/programs/[id]/complete-and-advance/route");
  const doc = createBlankDocument();
  doc.name = "Adjust fixture";
  doc.startDate = "2026-12-30";
  doc.weekdays = [3];
  doc.cycles = 2;
  const lift = createExercise("Bench");
  lift.trainingMax = 200;
  lift.rule = {
    version: 1, condition: { type: "sbs_reps" }, skipPolicy: "hold", partialPolicy: "hold",
    action: { variable: "trainingMax", unit: "lb", operation: "percent", amount: 0, rounding: { mode: "nearest", quantum: 5 }, timing: "per_exposure" },
  };
  lift.sets.forEach(set => { set.loadMode = "percent"; set.load = 70; });
  lift.sets[2].role = "amrap";
  if (warmup) lift.sets.unshift({ ...lift.sets[0], id: crypto.randomUUID(), role: "warmup", loadMode: "fixed", load: 45 });
  doc.weeks[0].days[0].exercises = [lift, createExercise("Bench")];
  const id = crypto.randomUUID();
  saveEditorDraft({ userId: owner, id, expectedRevision: 0, document: doc });
  const { runId, programId } = activateEditorDraft({ userId: owner, id, expectedRevision: 1 });
  const program = { params: Promise.resolve({ id: String(programId) }) };
  const slots = db.prepare("SELECT id FROM workout_occurrences WHERE program_run_id=? ORDER BY slot_index").all(runId) as { id: number }[];
  async function start(index: number): Promise<Session> {
    const response = await startRoute.POST(request({ occurrenceId: slots[index].id }), program);
    expect(response.status).toBe(201);
    return response.json();
  }
  const session = await start(0);
  const ctx = { params: Promise.resolve({ sessionId: String(session.id) }) };
  const setId = session.sets[0].id;
  const get = (target = setId) => route.GET(new Request(`http://localhost/api/adjust-load?setId=${target}`), ctx);
  const put = (body: object) => route.PUT(request(body, "PUT"), ctx);
  const change = async (scope: "today" | "max", value: number) => {
    const response = await get();
    expect(response.status).toBe(200);
    const { sessionRevision, stateRevision } = await response.json();
    return { scope, value, setId, sessionRevision, stateRevision, requestId: crypto.randomUUID() };
  };
  const resume = async (): Promise<Session> => (await sessionRoute.GET(new Request("http://localhost/api/session"), ctx)).json();
  const log = async (index: number, weight: number) => {
    const response = await setRoute.PUT(request({ setId: session.sets[index].id, actualReps: 15, actualWeight: weight }, "PUT"), ctx);
    expect(response.status).toBe(200);
  };
  const finish = async () => {
    const response = await completeRoute.POST(request({ sessionId: session.id }), program);
    expect(response.status).toBe(200);
  };
  const expected = () => db.prepare("SELECT expected_max FROM program_run_expected_maxes WHERE program_run_id=? AND shared_exercise_key=?").get(runId, lift.progressionKey);
  return { session, get, put, change, log, resume, start, finish, expected, ctx, runId, key: lift.progressionKey };
}

it("changes only unlogged work of the selected lift for today and holds its max on completion", async () => {
  const f = await fixture();
  await f.log(0, 140);
  const before = await f.resume();
  const body = await f.change("today", 125);
  const result = await f.put(body);
  expect(result.status).toBe(200);
  const saved = await f.resume();
  expect(saved.sets[0]).toEqual(before.sets[0]);
  expect(saved.sets.slice(3)).toEqual(before.sets.slice(3));
  expect(saved.sets.slice(1, 3).map(s => s.calculated_weight)).toEqual([125, 125]);
  expect(JSON.parse(saved.sets[1].editor_json!)).toMatchObject({ prescribedState: { trainingMax: 200 },
    adjustment: { scope: "today", value: 125, originalWeight: 140, originalMax: 200, requestId: body.requestId } });
  expect(f.expected()).toEqual({ expected_max: 200 });
  await f.log(1, 125);
  await f.log(2, 125);
  await f.finish();
  expect((await f.start(1)).sets[0]).toMatchObject({ training_max: 200, calculated_weight: 140 });
  expect((await f.put({ ...body, requestId: crypto.randomUUID() })).status).toBe(409);
});

it("rounds bar weight only, persists both maxes, deduplicates retries and rejects stale writes", async () => {
  const f = await fixture();
  const stale = await f.change("max", 180);
  await f.log(0, 140);
  expect((await f.put(stale)).status).toBe(409);
  const before = await f.resume();
  const body = await f.change("max", 181.25);
  const first = await f.put(body);
  expect(first.status).toBe(200);
  expect(await (await f.put(body)).json()).toEqual(await first.json());
  expect((await f.put({ ...body, value: 190 })).status).toBe(409);
  expect((await f.put({ ...body, requestId: crypto.randomUUID() })).status).toBe(409);
  const saved = await f.resume();
  expect(saved.revision).toBe(before.revision + 1);
  expect(saved.sets[0]).toEqual(before.sets[0]);
  expect(saved.sets[1]).toMatchObject({ training_max: 181.25, calculated_weight: 125 });
  expect(f.expected()).toEqual({ expected_max: 181.25 });
  expect(await (await f.get()).json()).toMatchObject({ trainingMax: 181.25, stateRevision: body.stateRevision + 1 });
  await f.log(1, 125);
  await f.log(2, 125);
  await f.finish();
  expect((await f.start(1)).sets[0]).toMatchObject({ training_max: 181.25, calculated_weight: 125 });
});

it("allows a future-only max after the last set, preserving recorded and prescribed values", async () => {
  const f = await fixture();
  for (const index of [0, 1, 2]) await f.log(index, 140);
  const before = await f.resume();
  expect((await f.put(await f.change("today", 120))).status).toBe(409);
  expect((await f.put(await f.change("max", 160))).status).toBe(200);
  const saved = await f.resume();
  expect(saved.sets).toEqual(before.sets);
  for (const set of saved.sets.slice(0, 3)) {
    expect(set).toMatchObject({ calculated_weight: 140, training_max: 200, actual_reps: 15, actual_weight: 140 });
    expect(JSON.parse(set.editor_json!).prescribedState.trainingMax).toBe(200);
  }
  await f.finish();
  expect((await f.start(1)).sets[0]).toMatchObject({ training_max: 160, calculated_weight: 110 });
});

it("holds a manual max even when changed back to the original and replayed by history correction", async () => {
  const f = await fixture();
  for (const index of [0, 1, 2]) await f.log(index, 140);
  const before = await f.resume();
  expect((await f.put(await f.change("max", 175))).status).toBe(200);
  expect((await f.put(await f.change("max", 200))).status).toBe(200);
  expect((await f.resume()).sets).toEqual(before.sets);
  await f.finish();
  const { previewCorrection } = await import("./history-service");
  const preview = previewCorrection(owner, f.session.id, [{ setId: f.session.sets[2].id, actualReps: 20, actualWeight: 140 }]);
  expect(preview.comparisons[0].corrected).toBe(preview.comparisons[0].previous);
  expect(preview.comparisons[0].corrected).toContain("Keep the current training max");
  expect((await f.start(1)).sets[0]).toMatchObject({ training_max: 200, calculated_weight: 140 });
});

it("checks ownership, inputs, legacy route, exercise kind, origin and concurrent progression changes", async () => {
  const f = await fixture();
  const body = await f.change("max", 170);
  auth.userId = other;
  expect((await f.get()).status).toBe(404);
  expect((await f.put(body)).status).toBe(404);
  auth.userId = owner;
  for (const change of [{ scope: "forever" }, { value: -1 }, { value: 0 }, { value: 10001 }, { value: "200" }, { requestId: "" }, { sessionRevision: null }, { stateRevision: null }]) {
    expect((await f.put({ ...body, ...change })).status).toBe(400);
  }
  const crossOrigin = request(body, "PUT");
  crossOrigin.headers.set("Origin", "https://elsewhere.example.test");
  expect((await route.PUT(crossOrigin, f.ctx)).status).toBe(403);
  expect((await f.get(f.session.sets[3].id)).status).toBe(409);
  expect((await f.put({ ...body, setId: 999999 })).status).toBe(404);
  const legacy = await import("@/app/api/sessions/[sessionId]/training-max/route");
  expect((await legacy.PUT(request({ exerciseName: "Bench", trainingMax: 100 }, "PUT"), f.ctx)).status).toBe(409);
  db.prepare("UPDATE program_editor_progression_state SET revision=revision+1 WHERE run_id=? AND progression_key=?").run(f.runId, f.key);
  expect((await f.put(body)).status).toBe(409);
  expect(f.expected()).toEqual({ expected_max: 200 });
  expect((await f.resume()).sets).toEqual(f.session.sets);
});

it("rejects a stale set save from a second device even when both devices saw an unlogged set", async () => {
  const f = await fixture();
  const sets = await import("@/app/api/sessions/[sessionId]/sets/route");
  const save = (expectedCalculatedWeight: number) => sets.PUT(request({
    setId: f.session.sets[0].id, actualWeight: 140, actualReps: 8,
    expectedActual: { reps: null, weight: null }, expectedCalculatedWeight,
  }, "PUT"), f.ctx);
  expect((await f.put(await f.change("today", 130))).status).toBe(200);
  expect((await save(140)).status).toBe(409);
  expect((await f.resume()).sets[0]).toMatchObject({ actual_reps: null, actual_weight: null, calculated_weight: 130 });
  expect((await save(130)).status).toBe(200);
  expect((await save(130)).status).toBe(200);
});

it("leaves fixed warmups alone when adjusting percentage working sets", async () => {
  const f = await fixture(true);
  expect((await f.put(await f.change("today", 130))).status).toBe(200);
  const saved = await f.resume();
  expect(saved.sets[0]).toEqual(f.session.sets[0]);
  expect(saved.sets.slice(1,4).map(set => set.calculated_weight)).toEqual([130,130,130]);
});
