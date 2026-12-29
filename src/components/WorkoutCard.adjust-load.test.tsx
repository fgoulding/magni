// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { WorkoutCard } from "./WorkoutCard";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
const props = { programId: 9, dayId: 3, programName: "SBS", dayName: "Bench", currentWeek: 1, currentDay: 1 };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const weight = (set: number) => screen.getByRole("spinbutton", { name: `Bench set ${set} weight (lb)` });
const change = (input: HTMLElement, value: string) => fireEvent.change(input, { target: { value } });
const setup = async (kind = "sbs_reps", logged = 1, failOnce = false) => {
  const carry = kind === "carry_load";
  const sets = [1, 2, 3].map(id => ({
    id, exercise_name: "Bench", sets: 1, set_number: id, reps: 5, rep_out_target: 5, superset_group: null,
    training_max: 200, calculated_weight: carry ? 0 : 140, actual_reps: id <= logged ? 5 : null, actual_weight: id <= logged ? 135 : null,
    editor_json: JSON.stringify({
      exerciseId: "bench", progressionKey: "bench-main", historyKey: "sbs-short:v1:bench", unit: "lb", versionId: 1,
      prescribedState: { trainingMax: 200 }, rule: { condition: { type: kind }, action: { variable: "trainingMax", rounding: { quantum: 5, mode: "nearest" } } },
      set: { id: String(id), role: !carry && id === 3 ? "amrap" : "work", loadMode: carry ? "working" : "percent", load: 70, repMin: 5, repMax: 5, effortKind: "none", restSeconds: 0 },
    }),
  }));
  const snapshot = { sets, trainingMax: 200, sessionRevision: 10, stateRevision: 4 };
  const requests: object[] = [];
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.includes("/sessions/current")) return json({ id: 20, sets });
    if (url.endsWith("/sets")) return json({ success: true });
    if (url.endsWith("/adjust-load?setId=1")) return json(snapshot);
    if (url.endsWith("/adjust-load")) {
      const body = JSON.parse(String(init?.body));
      requests.push(body);
      if (failOnce && requests.length === 1) throw new Error("network");
      return json({ ...snapshot, sessionRevision: 11, trainingMax: body.scope === "max" ? body.value : 200,
        sets: sets.map(row => row.actual_reps !== null ? row : { ...row, calculated_weight: 125 }) });
    }
    throw new Error("Unexpected request");
  });
  vi.stubGlobal("fetch", fetchMock);
  await act(async () => { render(<WorkoutCard {...props} />); });
  return { requests, snapshot, fetchMock };
};

beforeEach(() => {
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value), removeItem: (key: string) => storage.delete(key) });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("defaults to today only, keeps saved rows, and retries an uncertain response with the same change ID", async () => {
  const { requests } = await setup("sbs_reps", 1, true);
  expect(screen.getByText("AMRAP target · 5 reps · 140 lb")).toBeVisible();
  expect(screen.queryAllByText("Rest 0 s")).toHaveLength(0);
  click("Adjust weight");
  const input = await screen.findByRole("spinbutton", { name: "Working weight (lb)" });
  expect(input).toHaveValue(140);
  change(input, "125");
  expect(weight(2)).toHaveValue(140);
  click("Apply");
  expect(await screen.findByRole("alert")).toHaveTextContent(/retry/i);
  click("Apply");
  await waitFor(() => expect(weight(2)).toHaveValue(125));
  expect(weight(1)).toHaveValue(135);
  expect(weight(3)).toHaveValue(125);
  expect(requests).toEqual([expect.objectContaining({ scope: "today", setId: 1, sessionRevision: 10, stateRevision: 4, requestId: expect.any(String), value: 125 }), requests[0]]);
});

it("previews the rounded load for the new max and applies the precise max", async () => {
  const { requests } = await setup();
  click("Adjust weight");
  fireEvent.click(await screen.findByRole("button", { name: "Change training max" }));
  const input = screen.getByRole("spinbutton", { name: "Training max (lb)" });
  expect(input).toHaveValue(200);
  change(input, "0");
  expect(screen.getByRole("button", { name: "Apply" })).toBeDisabled();
  change(input, "181.25");
  expect(screen.getByText(/125 lb/)).toBeVisible();
  expect(weight(2)).toHaveValue(140);
  click("Apply");
  await waitFor(() => expect(weight(2)).toHaveValue(125));
  expect(requests).toEqual([expect.objectContaining({ scope: "max", value: 181.25 })]);
});

it("offers a future-only max after every set has been saved", async () => {
  await setup("sbs_reps", 3);
  click("Adjust weight");
  expect(await screen.findByRole("spinbutton", { name: "Training max (lb)" })).toHaveValue(200);
  expect(screen.queryByRole("button", { name: "Today only" })).not.toBeInTheDocument();
});

it("protects unsaved edits and refuses to adjust a newer workout unseen by the lifter", async () => {
  const { snapshot, requests } = await setup();
  change(weight(3), "130");
  click("Adjust weight");
  expect(await screen.findByText(/save.*edits/i)).toBeVisible();
  expect(weight(3)).toHaveValue(130);
  expect(requests).toHaveLength(0);
  click("Adjust weight");
  click("Save set 3");
  await screen.findByRole("button", { name: "Undo set 3" });
  snapshot.sets[1].actual_reps = 8;
  click("Adjust weight");
  expect(await screen.findByRole("alert")).toHaveTextContent(/reload/i);
  expect(requests).toHaveLength(0);
});

it("prefills untouched accessory working weights from the first saved set and respects drafts", async () => {
  await setup("carry_load", 0);
  expect(screen.queryByRole("button", { name: "Adjust weight" })).not.toBeInTheDocument();
  expect(screen.queryAllByText(/· 0 lb/)).toHaveLength(0);
  change(weight(3), "40");
  change(weight(1), "35");
  click("Save set 1");
  await waitFor(() => expect(weight(2)).toHaveValue(35));
  expect(weight(3)).toHaveValue(40);
  cleanup();
  await setup("carry_load", 1);
  expect(weight(2)).toHaveValue(135);
  expect(weight(3)).toHaveValue(40);
});

it.each(["Use saved values", "Keep my edits"] as const)("checks stale target across draft recovery, then honors %s", async action => {
  await setup("sbs_reps", 0);
  change(weight(1), "145");
  const key = "magni.planned-workout.20.draft.v1";
  expect(JSON.parse(localStorage.getItem(key)!)[1]).toMatchObject({ weight: "145", expectedCalculatedWeight: 140 });
  cleanup();
  const { snapshot, fetchMock } = await setup("sbs_reps", 0);
  const stale = snapshot.sets.map(set => ({ ...set, calculated_weight: 130 }));
  fetchMock.mockResolvedValueOnce(json({ error: "Target changed" }, 409)).mockResolvedValueOnce(json({ id: 20, sets: stale }));
  click("Save set 1");
  await screen.findByRole("button", { name: action === "Use saved values" ? action : "Keep my set 1 edits" });
  expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toMatchObject({ expectedCalculatedWeight: 140 });
  expect(weight(1)).toHaveValue(145);
  expect(weight(2)).toHaveValue(130);
  if (action === "Use saved values") {
    click(action);
    expect(weight(1)).toHaveValue(130);
  } else {
    click("Keep my set 1 edits");
    await screen.findByRole("button", { name: "Undo set 1" });
    expect(JSON.parse(String(fetchMock.mock.calls[3][1]?.body))).toMatchObject({ expectedCalculatedWeight: 130, actualWeight: 145 });
  }
});

it("uses the new weight after Undo and retains the entered reps across resume", async () => {
  const { snapshot } = await setup();
  const key = "magni.planned-workout.20.draft.v1";
  localStorage.setItem(key, JSON.stringify({ 2: { reps: "7", weight: "160", intent: "retained" } }));
  fireEvent(window, new Event("storage"));
  expect(weight(2)).toHaveValue(160);
  click("Adjust weight");
  change(await screen.findByRole("spinbutton", { name: "Working weight (lb)" }), "125");
  click("Apply");
  await waitFor(() => expect(weight(2)).toHaveValue(125));
  expect(JSON.parse(localStorage.getItem(key)!)[2]).toMatchObject({ reps: "7", weight: "125", intent: "retained" });
  expect(snapshot.sets[0].actual_weight).toBe(135);
});
