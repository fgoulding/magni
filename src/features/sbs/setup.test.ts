import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { buildSbsProgram, defaultAccessories, SBS_PREFIX, type SbsSetup } from "./plan";

let db: typeof import("@/lib/db").db;
let repository: typeof import("@/features/program-editor/repository");
let getSbsSetup: typeof import("./setup").getSbsSetup;
let getLatestTrainingMaxes: typeof import("@/features/programs/training-log").getLatestTrainingMaxes;
const user = () => Number(db.prepare("INSERT INTO users(email,password_hash) VALUES (?, 'hash')").run(crypto.randomUUID()+"@example.com").lastInsertRowid);

beforeAll(async () => {
  vi.stubEnv("DB_PATH", ":memory:");
  ({ db } = await import("@/lib/db"));
  repository = await import("@/features/program-editor/repository");
  ({ getSbsSetup } = await import("./setup"));
  ({ getLatestTrainingMaxes } = await import("@/features/programs/training-log"));
});
afterAll(() => { db?.close(); vi.unstubAllEnvs(); });

function start(userId: number, block: SbsSetup["block"]) {
  const accessories = defaultAccessories();
  accessories.squat = accessories.squat.flat().map(a => [a]);
  accessories.bench = [];
  const document = buildSbsProgram({ block, unit: "kg", rounding: 1.25, startDate: "2025-01-01",
    weekdays: [0,2,5], maxes: { squat: 130, bench: 80, deadlift: 170 }, loads: {}, accessories });
  const id = crypto.randomUUID();
  repository.saveEditorDraft({ userId, id, expectedRevision: 0, document });
  return repository.activateEditorDraft({ userId, id, expectedRevision: 1 });
}

it("scopes reused keys to a single owner and definition, ignores compatibility maxes", () => {
  const id = user();
  start(id, 1);
  const otherId = user();
  expect(getSbsSetup(otherId)).toMatchObject({ block: 1, maxes: {}, loads: {} });
  expect(getLatestTrainingMaxes(otherId)).toEqual([]);
  const other = start(otherId, 1);
  db.prepare("UPDATE program_definition_exercises SET name='Unrelated' WHERE program_definition_day_id IN (SELECT id FROM program_definition_days WHERE program_definition_id=(SELECT program_definition_id FROM program_runs WHERE id=?))").run(other.runId);
  expect(getLatestTrainingMaxes(id)).toEqual([
    { name: "Bench press", trainingMax: 80, unit: "kg" }, { name: "Deadlift", trainingMax: 170, unit: "kg" },
    { name: "Squat", trainingMax: 130, unit: "kg" },
  ]);
});

it.each([[1,2],[2,3],[3,1]] as const)("continues block %i as %i only on completion, retaining edits, splits and empty days", (block, next) => {
  const id = user();
  const run = start(id, block);
  const active = getSbsSetup(id);
  expect(active).toMatchObject({ block, activeProgramId: run.programId, unit: "kg", rounding: 1.25 });
  expect(active.previousProgramId).toBeUndefined();
  db.prepare("UPDATE program_editor_progression_state SET state_json=json_set(state_json,'$.trainingMax',133.2578) WHERE run_id=? AND progression_key=?").run(run.runId, SBS_PREFIX+"squat");
  db.prepare("UPDATE program_editor_progression_state SET state_json=json_set(state_json,'$.load',35.5) WHERE run_id=? AND progression_key=?").run(run.runId, SBS_PREFIX+"row");
  db.prepare("UPDATE program_runs SET status='completed',schedule_weekdays='[1,2,5]' WHERE id=?").run(run.runId);
  const setup = getSbsSetup(id);
  expect(setup).toMatchObject({ previousProgramId: run.programId, block: next, unit: "kg", rounding: 1.25,
    weekdays: [1,2,5], maxes: { squat: 133.2578, bench: 80, deadlift: 170 }, loads: { row: 35.5 } });
  expect(setup.accessories?.squat.map(group => group.length)).toEqual([1,1,1]);
  expect(setup.accessories?.bench).toEqual([]);
  expect(buildSbsProgram(setup).weeks[0].days[0].exercises[3].baseLoad).toBe(35.5);
  expect(setup.activeProgramId).toBeUndefined();
});

it("rejects a simultaneous start but allows a retry of the original and a later block", () => {
  const id = user();
  const active = start(id, 1);
  expect(repository.activateEditorDraft({ userId: id, id: active.draftId, expectedRevision: 1 })).toEqual(active);
  expect(() => start(id, 1)).toThrow(/already scheduled/);
  db.prepare("UPDATE program_runs SET status='paused' WHERE id=?").run(active.runId);
  expect(getSbsSetup(id).paused).toBe(true);
  expect(() => start(id, 1)).toThrow(/already scheduled/);
  db.prepare("UPDATE program_runs SET status='completed' WHERE id=?").run(active.runId);
  expect(start(id, 2).runId).toBeGreaterThan(active.runId);
});

it("prefers the remaining block's progression over original or one-time changes", async () => {
  const changes = await import("@/features/program-editor/active-changes");
  const id = user();
  const active = start(id, 1);
  const draft = repository.getEditorDraft(id, active.draftId)!;
  const first = db.prepare("SELECT id FROM workout_occurrences WHERE program_run_id=? ORDER BY slot_index LIMIT 1").get(active.runId) as { id: number };
  for (const [index, scope] of (["remaining_block","occurrence"] as const).entries()) {
    for (const week of draft.document.weeks) {
      week.days[0].exercises[0].trainingMax = index ? 50 : 115;
      week.days[0].exercises[1].baseLoad = index ? 30 : 47.5;
      week.days[0].exercises[1].name = index ? "One-time row" : "Hammer curl";
      for (const set of week.days[0].exercises[1].sets) set.repMax = index ? 15 : 12;
    }
    repository.saveEditorDraft({ userId: id, id: draft.id, expectedRevision: index+1, document: draft.document });
    const selection = { userId: id, draftId: draft.id, programId: active.programId, expectedDraftRevision: index+2,
      scope, occurrenceId: first.id, progressionState: "use_draft" as const };
    const { previewToken } = changes.previewActiveEditorChanges(selection);
    changes.applyActiveEditorChanges({ ...selection, expectedPreviewToken: previewToken, requestKey: crypto.randomUUID() });
  }
  expect(getLatestTrainingMaxes(id)).toContainEqual({ name: "Squat", trainingMax: 115, unit: "kg" });
  db.prepare("UPDATE program_runs SET status='completed' WHERE id=?").run(active.runId);
  expect(getSbsSetup(id).accessories?.squat[0][0]).toMatchObject({ name: "Hammer curl", max: 12 });
  expect(getSbsSetup(id)).toMatchObject({ maxes: { squat: 115 }, loads: { rdl: 47.5 } });
});

it("avoids ambiguous legacy placeholders, variants and other accounts' maxes", async () => {
  const { createProgramRun } = await import("@/features/programs/program-service");
  const id = user();
  for (const owner of [id, user()]) {
    const run = createProgramRun({ userId: owner, name: "Previous", numWeeks: 7 });
    const day = db.prepare("INSERT INTO program_definition_days (program_definition_id,name,day_number,sort_order,stable_key) VALUES (?, 'Day', 1, 1, ?)").run(run.definitionId, crypto.randomUUID());
    for (const [i, name] of ["Squat","Barbell bench press","Romanian deadlift"].entries()) {
      const key = crypto.randomUUID();
      db.prepare("INSERT INTO program_definition_exercises(program_definition_day_id,name,category,progression_type,sort_order,stable_key) VALUES (?,?,'main','sbs',?,?)").run(day.lastInsertRowid, name, i, key);
      db.prepare("INSERT INTO program_run_expected_maxes(program_run_id,shared_exercise_key,expected_max) VALUES (?,?,?)").run(run.runId, key, owner === id ? [100,145,180][i] : 200);
    }
  }
  expect(getSbsSetup(id).maxes).toEqual({ bench: 145 });
});
