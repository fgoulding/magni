import { describe, expect, it } from "vitest";
import { createBlankDocument, createExercise, validateDocument } from "./document";
import { resolveEditorSetPrescription } from "./prescription";
import {
  describeProgressionRule, evaluateProgression, previewProgressionScenarios, validateProgressionRule,
  type ProgressionInput, type ProgressionRuleV1,
} from "./progression";

const main: ProgressionRuleV1 = {
  version: 1, condition: { type: "sbs_reps" }, skipPolicy: "hold", partialPolicy: "hold",
  action: { variable: "trainingMax", unit: "lb", operation: "percent", amount: 0, rounding: { mode: "nearest", quantum: 2.5 }, timing: "per_exposure" },
};
const carry: ProgressionRuleV1 = {
  ...main, condition: { type: "carry_load" }, action: { ...main.action, variable: "load", operation: "add" },
};
const input: ProgressionInput = {
  rule: main, week: 1, status: "completed",
  state: { load: 40, trainingMax: 125, reps: 5, lastEvaluatedWeek: null, consecutiveFailures: 0 },
  sets: [
    { id: "warmup", role: "warmup", repMin: 2, repMax: 2, actualReps: null },
    { id: "first", role: "work", repMin: 5, repMax: 5, actualReps: 5, actualWeight: 90, prescribedWeight: 90 },
    { id: "last", role: "amrap", repMin: 5, repMax: 10, actualReps: 11, actualWeight: 90, prescribedWeight: 90 },
  ],
};

describe("SBS Short and accessory rules", () => {
  it.each([
    [0, 118.75], [8, 118.75], [9, 122.5], [10, 125], [11, 125.625],
    [12, 126.25], [13, 126.875], [14, 127.5], [15, 128.75], [40, 128.75],
  ])("uses %i reps on the final AMRAP to earn an unrounded max of %d", (actualReps, expected) => {
    const sets = input.sets.map(set => set.role === "amrap" ? { ...set, actualReps } : set);
    const result = evaluateProgression({ ...input, sets });
    expect(result.nextState.trainingMax).toBe(expected);
    expect(result.outcome === "hold").toBe(expected === input.state.trainingMax);
  });

  it("rounds the prescribed bar weight, preserving the earned max and original percentage", () => {
    const set = { ...createExercise().sets[0], loadMode: "percent" as const, load: 70 };
    const state = evaluateProgression(input).nextState;
    expect(resolveEditorSetPrescription({ set, rule: main, state }).weight).toBe(87.5);
    expect(state.trainingMax).toBe(125.625);
    expect(resolveEditorSetPrescription({ set, rule: null, state }).weight).toBe(87.9375);
  });

  it("uses the same evaluator for rep-out scenarios and holds all deload scenarios", () => {
    const scenarios = previewProgressionScenarios(input);
    expect(scenarios.map(item => item.result.nextState.trainingMax)).toEqual([125.625, 122.5, 125, 125]);
    const deload = previewProgressionScenarios({ ...input, isDeload: true, sets: input.sets.slice(0, 2) });
    expect(deload.every(item => item.result.reason === "fixed_deload")).toBe(true);
    expect(evaluateProgression({ ...input, sets: input.sets.slice(0, 2) }).reason).toBe("missing_target_set");
    expect(describeProgressionRule(main)).toMatch(/AMRAP/);
  });

  it.each([{ adjusted: true }, { actualWeight: 95 }, { actualWeight: null }, { actualReps: null }])(
    "holds the entire main lift for an adjusted, off-target or missing work set %o", change => {
      const sets = input.sets.map(set => set.id === "first" ? { ...set, ...change } : set);
      expect(evaluateProgression({ ...input, sets })).toMatchObject({ outcome: "hold", nextState: input.state });
    },
  );

  it("remembers the last accessory load exactly, including zero, after a full lift only", () => {
    const sets = input.sets.map(set => set.id === "last" ? { ...set, role: "work" as const, actualWeight: 41.25 } : set);
    const accessory = { ...input, rule: carry, sets };
    expect(evaluateProgression(accessory).nextState.load).toBe(41.25);
    expect(evaluateProgression({ ...accessory, sets: sets.map(set => ({ ...set, actualWeight: 0 })) }).nextState.load).toBe(0);
    for (const change of [{ status: "partial" }, { status: "skipped" }, { isDeload: true }] as const) {
      expect(evaluateProgression({ ...accessory, ...change }).nextState).toEqual(input.state);
    }
    expect(describeProgressionRule(carry)).toMatch(/last/i);
  });

  it.each([main, carry])("requires a consistent specialized action and hold policies", rule => {
    expect(validateProgressionRule(rule)).toEqual([]);
    for (const action of [{ amount: 2 }, { timing: "weekly" }, { rounding: { mode: "down", quantum: 2.5 } },
      { operation: rule.action.operation === "percent" ? "add" : "percent" },
      { variable: rule.action.variable === "load" ? "trainingMax" : "load" }]) {
      expect(validateProgressionRule({ ...rule, action: { ...rule.action, ...action } })).not.toEqual([]);
    }
    expect(validateProgressionRule({ ...rule, skipPolicy: "count_failure" })).not.toEqual([]);
    expect(validateProgressionRule({ ...rule, partialPolicy: "count_failure" })).not.toEqual([]);
    expect(validateProgressionRule({ ...rule, failureReset: { afterFailures: 2, percent: 5, rounding: rule.action.rounding } })).not.toEqual([]);
  });

  it("rejects ineffective load modes, misplaced or absent AMRAPs and deload rep-outs at activation", () => {
    const doc = createBlankDocument();
    doc.startDate = "2026-12-30";
    doc.name = "Short";
    doc.weekdays = [1];
    const lift = createExercise("Bench");
    doc.weeks[0].days[0].exercises = [lift];
    lift.rule = carry;
    expect(validateDocument(doc)).toEqual([]);
    lift.sets.forEach(set => { set.loadMode = "percent"; set.load = 70; });
    expect(validateDocument(doc)).not.toEqual([]);
    lift.rule = main;
    expect(validateDocument(doc)).not.toEqual([]);
    lift.sets[0].role = "amrap";
    expect(validateDocument(doc)).not.toEqual([]);
    lift.sets[0].role = "work";
    lift.sets[2].role = "amrap";
    expect(validateDocument(doc)).toEqual([]);
    lift.sets[0].loadMode = "working";
    expect(validateDocument(doc)).not.toEqual([]);
    lift.sets[0].loadMode = "percent";
    doc.weeks[0].deload = true;
    expect(validateDocument(doc)).not.toEqual([]);
    lift.sets[2].role = "work";
    expect(validateDocument(doc)).toEqual([]);
  });
});
