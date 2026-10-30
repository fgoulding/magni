// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WorkoutCard } from "./WorkoutCard";
import type { SessionResponse } from "./workout-card-utils";

const router = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("./WorkoutTmEditor", () => ({ WorkoutTmEditor: () => <p>Legacy max editor</p> }));
const props = { occurrenceId: 19, programId: 4, dayId: 5, programName: "Custom strength", dayName: "Upper", currentWeek: 1, currentDay: 1 };
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const dialogMethods = ["showModal", "close"].map(name => [name, Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, name)] as const);

function session(logged = false, unit = "lb"): SessionResponse {
  return { id: 32, sets: [1, 2, 3].map((number) => ({
    id: number, exercise_name: "Row", reps: 8, sets: 1, set_number: number, rep_out_target: 12,
    calculated_weight: 40, training_max: 100, actual_reps: logged && number === 1 ? 10 : null,
    actual_weight: logged && number === 1 ? 40 : null, superset_group: null, progression_type: "custom",
    editor_json: JSON.stringify({ exerciseId: "row", progressionKey: "row-state", baseLoad: 40, trainingMax: 100, unit,
      initialReps: 8, deload: false, versionId: 1, rule: null,
      set: { id: `work-${number}`, role: "work", repMin: 8, repMax: 12, loadMode: "working", load: 0, effortKind: "rpe", effort: 8,
        restSeconds: 120, tempo: "3-1-1", notes: number === 1 ? "Keep chest supported" : "" },
    }),
  })) };
}
const edit = (name: string, value: string) => fireEvent.change(screen.getByRole("spinbutton", { name }), { target: { value } });
async function expectSetSaved(number: number) {
  await waitFor(() => {
    expect(screen.queryByRole("button", { name: `Save set ${number}` })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: `Undo set ${number}` })).toBeEnabled();
  });
}
function mockServer(initial = session(), save: (url: string, init?: RequestInit) => Promise<Response> = async () => response({ success: true })) {
  const fetchMock = vi.fn((url: string, init?: RequestInit) => url.includes("/sessions/current") ? Promise.resolve(response(initial)) : save(url, init));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}
// Ordinary fixtures wait for the resumed session and its passive store snapshot.
// The commit-boundary regressions below deliberately bypass this readiness helper.
async function renderResumedWorkout() {
  let mounted!: ReturnType<typeof render>;
  await act(async () => { mounted = render(<WorkoutCard {...props} />); });
  return mounted;
}
// Dispatch at the async session's DOM commit, before its passive store snapshot
// update. A command must use persisted input even when the UI has not caught up.
function atResumedInputCommit(action: () => void) {
  return new Promise<void>((resolve, reject) => {
    const observer = new MutationObserver(() => {
      if (!screen.queryByRole("spinbutton", { name: "Row set 1 reps" })) return;
      observer.disconnect();
      try { action(); resolve(); } catch (error) { reject(error); }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    render(<WorkoutCard {...props} />);
  });
}
beforeEach(() => {
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value), removeItem: (key: string) => storage.delete(key) });
});
afterEach(() => {
  cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); router.refresh.mockClear();
  for (const [name, descriptor] of dialogMethods) {
    if (descriptor) Object.defineProperty(HTMLDialogElement.prototype, name, descriptor);
    else Reflect.deleteProperty(HTMLDialogElement.prototype, name);
  }
});

describe("custom workout set logging and draft recovery", () => {
  it.each([false, true])("saves the latest draft before the resumed subscription settles (edit weight: %s)", async (editWeight) => {
    const save = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>().mockImplementation(async () => response({ success: true }));
    mockServer(session(), save);
    await atResumedInputCommit(() => {
      edit("Row set 1 reps", "10");
      if (editWeight) edit("Row set 1 weight (lb)", "42.5");
      fireEvent.click(screen.getByRole("button", { name: "Save set 1" }));
    });
    await expectSetSaved(1);
    expect(save).toHaveBeenCalledTimes(1);
    expect(JSON.parse(save.mock.calls[0][1]!.body as string)).toEqual({ setId: 1, actualReps: 10, actualWeight: editWeight ? 42.5 : 40, expectedActual: { reps: null, weight: null } });
  });

  it("asks before finishing with an edit made before the resumed subscription settles", async () => {
    HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
    HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
    const save = vi.fn().mockResolvedValue(response({ success: true }));
    mockServer(session(), save);
    await atResumedInputCommit(() => {
      edit("Row set 1 reps", "10");
      fireEvent.click(screen.getByRole("button", { name: "Finish Workout" }));
    });
    expect(await screen.findByRole("dialog", { name: "Finish with saved sets?" })).toBeVisible();
    expect(save).not.toHaveBeenCalled();
    expect(JSON.parse(localStorage.getItem("magni.planned-workout.32.draft.v1")!)[1].reps).toBe("10");
  });

  it.each(["removed", "retained", "changed"] as const)("uses the current %s draft and its original save baseline", async (state) => {
    const key = "magni.planned-workout.32.draft.v1";
    localStorage.setItem(key, JSON.stringify({ 1: { reps: "8", weight: "40", expectedActual: { reps: 9, weight: 40 } } }));
    const save = vi.fn().mockResolvedValue(response({ success: true }));
    mockServer(session(true), save);
    await renderResumedWorkout();
    if (state === "removed") localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify({ 1: state === "retained"
      ? { reps: "2", weight: "20", intent: "retained", expectedActual: { reps: null, weight: null } }
      : { reps: "6", weight: "42.5", expectedActual: { reps: 8, weight: 40 } } }));
    fireEvent.click(screen.getByRole("button", { name: "Save set 1" }));
    await expectSetSaved(1);
    expect(save).toHaveBeenCalledTimes(1);
    expect(JSON.parse(save.mock.calls[0][1].body)).toEqual(state === "changed"
      ? { setId: 1, actualReps: 6, actualWeight: 42.5, expectedActual: { reps: 8, weight: 40 } }
      : { setId: 1, actualReps: 10, actualWeight: 40, expectedActual: { reps: 10, weight: 40 } });
  });

  it.each(["save", "finish"] as const)("blocks %s when an Undo draft arrives before its notification", async (command) => {
    const save = vi.fn(); mockServer(session(true), save);
    localStorage.setItem("magni.planned-workout.32.draft.v1", JSON.stringify({ 1: { reps: "8", weight: "40", expectedActual: { reps: 10, weight: 40 } } }));
    await renderResumedWorkout();
    localStorage.setItem("magni.planned-workout.32.draft.v1", JSON.stringify({ 1: { reps: "10", weight: "40", intent: "undo", expectedActual: { reps: 10, weight: 40 } } }));
    fireEvent.click(screen.getByRole("button", { name: command === "save" ? "Save set 1" : "Finish Workout" }));
    expect(save).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem("magni.planned-workout.32.draft.v1")!)[1].intent).toBe("undo");
  });

  it.each([
    { sessionUnit: "lb" as const, authoredUnit: "kg" as const, total: "84" },
    { sessionUnit: "kg" as const, authoredUnit: "lb" as const, total: "49" },
  ])("keeps authored $authoredUnit and added $sessionUnit loads unchanged while normalizing the recap", async ({ sessionUnit, authoredUnit, total }) => {
    const body = session(false, authoredUnit);
    body.unit = sessionUnit;
    body.sets = [{ ...body.sets[0], reps: 2, rep_out_target: 2, calculated_weight: 10 }];
    const accessory = { id: 4, exercise_name: "Curl", reps: 2, sets: 1, set_number: 1, rep_out_target: 2, calculated_weight: 20, actual_reps: null, actual_weight: null, superset_group: null, editor_json: null };
    const save = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>().mockImplementation(async (url, init) => response(init?.method === "POST" && url.endsWith("/sets") ? { sets: [accessory] } : { success: true }));
    mockServer(body, save);
    await renderResumedWorkout();
    expect(await screen.findByRole("spinbutton", { name: `Row set 1 weight (${authoredUnit})` })).toHaveValue(10);
    fireEvent.click(screen.getByRole("button", { name: "Add exercise" }));
    expect(screen.getByRole("spinbutton", { name: "Weight" }).closest("label")).toHaveTextContent(`Weight (${sessionUnit})`);
    fireEvent.change(screen.getByLabelText("New exercise name"), { target: { value: "Curl" } });
    edit("Sets", "1"); edit("New exercise reps", "2"); edit("Weight", "20");
    fireEvent.click(screen.getByRole("button", { name: "Add to workout" }));
    expect(await screen.findByRole("spinbutton", { name: `Curl set 1 weight (${sessionUnit})` })).toHaveValue(20);
    const row = within(screen.getByRole("heading", { name: "Row" }).closest("section")!);
    const curl = within(screen.getByRole("heading", { name: "Curl" }).closest("section")!);
    fireEvent.click(row.getByRole("button", { name: "Save set 1" }));
    await waitFor(() => expect(row.getByRole("button", { name: "Undo set 1" })).toBeEnabled());
    fireEvent.click(curl.getByRole("button", { name: "Save set 1" }));
    await waitFor(() => expect(curl.getByRole("button", { name: "Undo set 1" })).toBeEnabled());
    expect(save.mock.calls.filter(([, init]) => init?.method === "PUT").map(([, init]) => JSON.parse(init!.body as string))).toEqual([
      { setId: 1, actualReps: 2, actualWeight: 10, expectedActual: { reps: null, weight: null } },
      { setId: 4, actualReps: 2, actualWeight: 20, expectedActual: { reps: null, weight: null } },
    ]);
    expect(JSON.parse(save.mock.calls[0][1]!.body as string)).toEqual({ name: "Curl", sets: 1, reps: 2, weight: 20 });
    fireEvent.click(screen.getByRole("button", { name: "Finish Workout" }));
    expect(await screen.findByText("Workout complete")).toBeVisible();
    expect(screen.getByText(`${sessionUnit} moved`).previousElementSibling).toHaveTextContent(total);
    expect(screen.getByText(`20 ${authoredUnit} total`)).toBeVisible();
    expect(screen.getByText(`40 ${sessionUnit} total`)).toBeVisible();
  });

  it("shows independent editable ranges and context for identical sets without a legacy training-max editor", async () => {
    mockServer(session(false, "kg"));
    await renderResumedWorkout();
    expect(await screen.findByRole("spinbutton", { name: "Row set 1 reps" })).toHaveValue(12);
    expect(screen.getByRole("spinbutton", { name: "Row set 2 reps" })).toHaveValue(12);
    expect(screen.getByRole("spinbutton", { name: "Row set 3 weight (kg)" })).toHaveValue(40);
    expect(screen.getAllByText(/Target · 8–12 reps/)).toHaveLength(3);
    expect(screen.getAllByText(/RPE 8/)).toHaveLength(3);
    expect(screen.getAllByText(/Rest 120 s/)).toHaveLength(3);
    expect(screen.getAllByText(/Tempo 3-1-1/)).toHaveLength(3);
    expect(screen.getByText("Keep chest supported")).toBeInTheDocument();
    expect(screen.queryByText("Legacy max editor")).not.toBeInTheDocument();
  });

  it("saves only one selected physical set and finishes partial with 400 lb", async () => {
    const save = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>().mockImplementation(async () => response({ success: true }));
    mockServer(session(), save);
    await renderResumedWorkout();
    await screen.findByRole("spinbutton", { name: "Row set 1 reps" });
    edit("Row set 1 reps", "10");
    fireEvent.click(screen.getByRole("button", { name: "Save set 1" }));
    await expectSetSaved(1);
    expect(save).toHaveBeenCalledTimes(1);
    expect(JSON.parse(save.mock.calls[0][1]!.body as string)).toEqual({ setId: 1, actualReps: 10, actualWeight: 40, expectedActual: { reps: null, weight: null } });
    fireEvent.click(screen.getByRole("button", { name: "Finish Workout" }));
    expect(await screen.findByText("Workout complete")).toBeInTheDocument();
    expect(screen.getByText("400 lb total")).toBeInTheDocument();
  });

  it("marks a changed logged set unsaved and restores pending strings after remount", async () => {
    mockServer(session(true));
    const first = await renderResumedWorkout();
    await screen.findByRole("spinbutton", { name: "Row set 1 reps" });
    edit("Row set 1 reps", "7");
    expect(screen.getByRole("button", { name: "Save set 1" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText("Unsaved")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Finish Workout" })).toBeEnabled();
    first.unmount();
    await renderResumedWorkout();
    expect(await screen.findByRole("spinbutton", { name: "Row set 1 reps" })).toHaveValue(7);
    expect(screen.getByText("Unsaved")).toBeInTheDocument();
  });

  it("keeps edits made during a save pending after an older acknowledgement", async () => {
    let resolve!: (value: Response) => void;
    const save = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>()
      .mockImplementationOnce(() => new Promise<Response>((done) => { resolve = done; }))
      .mockResolvedValue(response({ actual_reps: 8, actual_weight: 40 }));
    mockServer(session(true), save);
    await renderResumedWorkout();
    await screen.findByRole("spinbutton", { name: "Row set 1 reps" });
    edit("Row set 1 reps", "7");
    fireEvent.click(screen.getByRole("button", { name: "Save set 1" }));
    expect(screen.getByText("Saving…")).toBeInTheDocument();
    edit("Row set 1 reps", "8");
    await act(async () => resolve(response({ actual_reps: 7, actual_weight: 40 })));
    expect(screen.getByText("Unsaved")).toBeInTheDocument();
    expect(screen.getByRole("spinbutton", { name: "Row set 1 reps" })).toHaveValue(8);
    expect(screen.getByRole("button", { name: "Save set 1" })).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(screen.getByRole("button", { name: "Save set 1" }));
    await expectSetSaved(1);
    expect(JSON.parse(save.mock.calls[1][1]!.body as string)).toMatchObject({ actualReps: 8, expectedActual: { reps: 7, weight: 40 } });
  });

  it("preserves failed values and retries exactly the pending set", async () => {
    const save = vi.fn().mockRejectedValueOnce(new Error("Connection lost")).mockResolvedValue(response({ success: true }));
    mockServer(session(), save);
    const first = await renderResumedWorkout();
    await screen.findByRole("spinbutton", { name: "Row set 2 reps" });
    edit("Row set 2 reps", "11");
    edit("Row set 2 weight (lb)", "42.5");
    fireEvent.click(screen.getByRole("button", { name: "Save set 2" }));
    expect(await screen.findByText("Save failed")).toBeInTheDocument();
    first.unmount();
    await renderResumedWorkout();
    expect(await screen.findByRole("spinbutton", { name: "Row set 2 reps" })).toHaveValue(11);
    fireEvent.click(screen.getByRole("button", { name: "Save set 2" }));
    await expectSetSaved(2);
    expect(JSON.parse(save.mock.calls[1][1].body)).toEqual({ setId: 2, actualReps: 11, actualWeight: 42.5, expectedActual: { reps: null, weight: null } });
  });

  it("never treats an empty input as a performed zero-rep set", async () => {
    const save = vi.fn();
    mockServer(session(), save);
    await renderResumedWorkout();
    await screen.findByRole("spinbutton", { name: "Row set 1 reps" });
    edit("Row set 1 reps", "");
    fireEvent.click(screen.getByRole("button", { name: "Save set 1" }));
    expect(save).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("Enter whole reps");
  });

  it.each([false, true])("lets lifters correct weight directly without a discard action (saved: %s)", async (logged) => {
    const save = vi.fn().mockResolvedValue(response({ success: true }));
    mockServer(session(logged), save);
    await renderResumedWorkout();
    edit("Row set 1 weight (lb)", "42.5");
    expect(screen.queryByRole("button", { name: /Discard set/ })).not.toBeInTheDocument();
    edit("Row set 1 weight (lb)", "40");
    expect(screen.getByRole("spinbutton", { name: "Row set 1 weight (lb)" })).toHaveValue(40);
    expect(save).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Save set 1" })).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(screen.getByRole("button", { name: "Save set 1" }));
    await expectSetSaved(1);
    expect(JSON.parse(save.mock.calls[0][1].body)).toEqual({ setId: 1, actualReps: logged ? 10 : 12, actualWeight: 40,
      expectedActual: logged ? { reps: 10, weight: 40 } : { reps: null, weight: null } });
  });

  it("shows bodyweight plus added kg and counts only acknowledged added load", async () => {
    const body = session(false, "kg");
    body.sets = body.sets.slice(0, 1).map((set) => ({ ...set, exercise_name: "Pull-up", calculated_weight: 5,
      editor_json: JSON.stringify({ ...JSON.parse(set.editor_json!), set: { ...JSON.parse(set.editor_json!).set, loadMode: "added", load: 5 } }),
    }));
    mockServer(body);
    await renderResumedWorkout();
    expect(await screen.findByText(/BW \+5 kg/)).toBeInTheDocument();
    expect(screen.getByRole("spinbutton", { name: "Pull-up set 1 weight (kg)" })).toHaveValue(5);
    edit("Pull-up set 1 reps", "10");
    fireEvent.click(screen.getByRole("button", { name: "Save set 1" }));
    await expectSetSaved(1);
    fireEvent.click(screen.getByRole("button", { name: "Finish Workout" }));
    expect(await screen.findByText("50 kg total")).toBeInTheDocument();
  });

  it("recovers each legacy flat-lift row and saves only the selected physical set", async () => {
    const body = session();
    body.sets = body.sets.map((set) => ({ ...set, editor_json: null, training_max: null }));
    const save = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>().mockImplementation(async () => response({ success: true }));
    mockServer(body, save);
    const first = await renderResumedWorkout();
    await screen.findByRole("spinbutton", { name: "Row set 3 reps" });
    edit("Row set 3 reps", "9");
    first.unmount();
    await renderResumedWorkout();
    expect(await screen.findByRole("spinbutton", { name: "Row set 3 reps" })).toHaveValue(9);
    fireEvent.click(screen.getByRole("button", { name: "Save set 3" }));
    await screen.findByText("Saved");
    expect(save).toHaveBeenCalledTimes(1);
    expect(JSON.parse(save.mock.calls[0][1]!.body as string)).toEqual({ setId: 3, actualReps: 9, actualWeight: 40, expectedActual: { reps: null, weight: null } });
  });

  it("keeps edits recoverable in memory when device storage is unavailable and explains the limit", async () => {
    vi.stubGlobal("localStorage", { getItem: () => { throw new Error("Storage unavailable"); }, setItem: () => { throw new Error("Storage unavailable"); }, removeItem: () => { throw new Error("Storage unavailable"); } });
    const body = session(); body.id = 123; body.sets = body.sets.slice(0, 1);
    mockServer(body);
    const first = await renderResumedWorkout();
    await screen.findByRole("spinbutton", { name: "Row set 1 reps" });
    edit("Row set 1 reps", "10");
    expect(screen.getByText(/Device storage is unavailable/)).toBeInTheDocument();
    first.unmount();
    await renderResumedWorkout();
    expect(await screen.findByRole("spinbutton", { name: "Row set 1 reps" })).toHaveValue(10);
    expect(screen.getByText(/Device storage is unavailable/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save set 1" }));
    await expectSetSaved(1);
  });

  it("does not acknowledge a truncated successful completion response", async () => {
    mockServer(session(true), async () => new Response("", { status: 200 }));
    await renderResumedWorkout();
    await screen.findByRole("spinbutton", { name: "Row set 1 reps" });
    fireEvent.click(screen.getByRole("button", { name: "Finish Workout" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not confirm completion");
    expect(screen.queryByText("Workout complete")).not.toBeInTheDocument();
  });

  it("resumes the first group with local pending edits before later unlogged groups", async () => {
    const body = session(true);
    body.sets = [body.sets[0], { ...body.sets[1], exercise_name: "Press" }];
    localStorage.setItem("magni.planned-workout.32.draft.v1", JSON.stringify({ 1: { reps: "7", weight: "40" } }));
    mockServer(body);
    await renderResumedWorkout();
    expect(await screen.findByRole("spinbutton", { name: "Row set 1 reps" })).toHaveValue(7);
  });

  it("keeps acknowledged legacy sets when collapsing and reopening a lift", async () => {
    const body = session(true);
    body.sets = [{ ...body.sets[0], editor_json: null, training_max: null }];
    mockServer(body);
    await renderResumedWorkout();
    fireEvent.click(await screen.findByRole("button", { name: "Collapse Row" }));
    fireEvent.click(screen.getByRole("button", { name: "Expand Row" }));
    expect(screen.getByRole("region", { name: "Workout progress" })).toHaveTextContent("1 of 1 sets saved");
    expect(screen.getByRole("region", { name: "Workout progress" })).not.toHaveTextContent("Recorded volume");
    expect(screen.getByRole("spinbutton", { name: "Row set 1 reps" })).toHaveValue(10);
  });

  it("retains an old draft baseline through reload and resolves a409 only after an explicit choice", async () => {
    const body = session(true);
    localStorage.setItem("magni.planned-workout.32.draft.v1", JSON.stringify({ 1: { reps: "8", weight: "40", expectedActual: { reps: 9, weight: 40 } } }));
    const latest = { ...body, sets: body.sets.map((set) => set.id === 1 ? { ...set, actual_reps: 11 } : set) };
    const saves: object[] = [];
    mockServer(body, async (url, init) => {
      if (init?.method === "PUT") {
        saves.push(JSON.parse(init.body as string));
        return saves.length === 1 ? response({ error: "This set changed in another device." }, 409) : response({ actual_reps: 8, actual_weight: 40 });
      }
      if (url === "/api/sessions/32") return response(latest);
      return response({ success: true });
    });
    await renderResumedWorkout();
    await screen.findByRole("spinbutton", { name: "Row set 1 reps" });
    fireEvent.click(screen.getByRole("button", { name: "Save set 1" }));
    expect(await screen.findByText("Saved elsewhere: 11 reps at 40 lb.")).toBeInTheDocument();
    expect(screen.getByRole("spinbutton", { name: "Row set 1 reps" })).toHaveValue(8);
    expect(saves[0]).toMatchObject({ expectedActual: { reps: 9, weight: 40 } });
    fireEvent.click(screen.getByRole("button", { name: "Keep my set 1 edits" }));
    await expectSetSaved(1);
    expect(saves[1]).toMatchObject({ actualReps: 8, expectedActual: { reps: 11, weight: 40 } });
  });

  it("keeps progression explanations out of the completed workout summary", async () => {
    mockServer(session(true), async (url) => response(url.includes("complete-and-advance") ? {
      success: true, progressionDecisions: [{ progressionKey: "row-state", exerciseName: "Row", result: { explanation: "All work sets reached 12 reps. Next load: 42.5 lb." } }],
    } : { prs: [] }));
    await renderResumedWorkout();
    await screen.findByRole("spinbutton", { name: "Row set 1 reps" });
    fireEvent.click(screen.getByRole("button", { name: "Finish Workout" }));
    expect(await screen.findByText("Workout complete")).toBeInTheDocument();
    expect(screen.queryByText("Progression", { exact: true })).not.toBeInTheDocument();
    expect(screen.queryByText("All work sets reached 12 reps. Next load: 42.5 lb.")).not.toBeInTheDocument();
  });

  it("keeps the latest persisted edit when explicitly resolving a save conflict", async () => {
    const body = session(true);
    const saves: object[] = [];
    mockServer(body, async (_url, init) => {
      if (init?.method === "PUT") {
        saves.push(JSON.parse(init.body as string));
        return saves.length === 1 ? response({ error: "Changed elsewhere" }, 409) : response({ actual_reps: 7, actual_weight: 42.5 });
      }
      return response({ ...body, sets: body.sets.map(set => set.id === 1 ? { ...set, actual_reps: 11 } : set) });
    });
    await renderResumedWorkout();
    edit("Row set 1 reps", "8");
    fireEvent.click(screen.getByRole("button", { name: "Save set 1" }));
    await screen.findByText("Saved elsewhere: 11 reps at 40 lb.");
    localStorage.setItem("magni.planned-workout.32.draft.v1", JSON.stringify({ 1: { reps: "7", weight: "42.5", expectedActual: { reps: 10, weight: 40 } } }));
    fireEvent.click(screen.getByRole("button", { name: "Keep my set 1 edits" }));
    await expectSetSaved(1);
    expect(saves).toHaveLength(2);
    expect(saves[1]).toEqual({ setId: 1, actualReps: 7, actualWeight: 42.5, expectedActual: { reps: 11, weight: 40 } });
  });
});
