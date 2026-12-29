import type { ProgramSetV1 } from "./document";
import { roundProgressionValue, type ProgressionRuleV1, type ProgressionState } from "./progression";

export function resolveEditorSetWeight(set: ProgramSetV1, rule: ProgressionRuleV1 | null, state: ProgressionState): number {
  switch (set.loadMode) {
    case "working": return state.load;
    case "percent": {
      const weight = Number((state.trainingMax * set.load / 100).toPrecision(15));
      return rule?.condition.type === "sbs_reps" ? roundProgressionValue(weight, rule.action.rounding) : weight;
    }
    case "bodyweight": return 0;
    case "fixed": case "added": return set.load;
    default: throw new Error("The frozen prescription has an unsupported load mode.");
  }
}

/** Pure resolution shared by pending execution and hypothetical authoring.
 * Started sessions retain their saved prescription instead of resolving again. */
export function resolveEditorSetPrescription({ set, rule, state, initialReps }: {
  set: ProgramSetV1; rule: ProgressionRuleV1 | null; state: ProgressionState; initialReps?: number;
}): { weight: number; repMin: number; repMax: number } {
  let weight = resolveEditorSetWeight(set, rule, state);
  if (!Number.isFinite(weight) || weight < 0) throw new Error("The resolved working weight must be nonnegative and finite.");
  weight = Number(weight.toPrecision(15));
  let repMin = set.repMin;
  let repMax = set.repMax;
  if (rule?.action.variable === "reps" && set.role !== "warmup") {
    if (!Number.isSafeInteger(initialReps) || initialReps! < 1) throw new Error("Rep progression requires the exercise's original minimum rep target.");
    const delta = state.reps - initialReps!;
    repMin = Math.max(1, repMin + delta);
    repMax = Math.max(repMin, repMax + delta);
  }
  return { weight, repMin, repMax };
}
