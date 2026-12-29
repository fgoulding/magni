import { SBS_PREFIX } from "./identity";
import { createDay, createExercise, createSet, createWeek, validateDocument, type ProgramDocumentV1, type ProgramExerciseV1 } from "@/features/program-editor/document";
import type { ProgressionRuleV1 } from "@/features/program-editor/progression";
import { sbsTemplate, sbsCycle2Template, sbsCycle3Template } from "@/features/training-templates/templates/sbs";

export type SbsKey = "squat" | "bench" | "deadlift";
export type SbsAccessory = { key: string; name: string; min: number; max: number; bodyweight: boolean };
export type SbsAccessoriesByDay = Record<SbsKey, SbsAccessory[][]>;
export type SbsSetup = {
  block: 1 | 2 | 3;
  unit: "lb" | "kg";
  rounding: number;
  startDate: string;
  weekdays: number[];
  maxes: Partial<Record<SbsKey, number>>;
  loads: Record<string, number>;
  previousProgramId?: number;
  activeProgramId?: number;
  paused?: boolean;
  accessories?: SbsAccessoriesByDay;
};

const lift = (key: string, name: string, min: number, max: number, bodyweight = false): SbsAccessory =>
  ({ key, name, min, max, bodyweight });

export const SBS_DAYS = [
  { key: "squat", name: "Squat", single: lift("rdl", "Dumbbell Romanian deadlift", 8, 10),
    pair: [lift("spoto", "Spoto press", 6, 8), lift("row", "One-arm dumbbell row", 8, 12)] },
  { key: "bench", name: "Bench press", single: lift("pause", "Paused squat", 6, 8),
    pair: [lift("bstancedl", "B-stance dumbbell deadlift", 8, 10), lift("pullup", "Pull-up", 6, 10, true)] },
  { key: "deadlift", name: "Deadlift", single: lift("chinup", "Chin-up", 6, 10, true),
    pair: [lift("ohp", "Overhead press", 6, 8), lift("split", "Bulgarian split squat", 8, 10)] },
] as const;
export const MAX_ACCESSORIES = 8;
export { SBS_PREFIX } from "./identity";
export const sbsName = (block: SbsSetup["block"]) => "SBS Short · Block " + block;

export function defaultAccessories(): SbsAccessoriesByDay {
  return Object.fromEntries(SBS_DAYS.map(day => [day.key, [[{ ...day.single }], day.pair.map(a => ({ ...a }))]])) as SbsAccessoriesByDay;
}

const templates = [sbsTemplate, sbsCycle2Template, sbsCycle3Template];
export function sbsWeek(block: SbsSetup["block"], week: number) {
  const first = templates[block - 1]?.weeksByCategory.main?.[week - 1]?.ramp?.[0];
  if (!first) throw new Error("Choose a valid SBS block and week.");
  return { percent: Number((first.intensityPct * 100).toFixed(2)), reps: first.reps, target: week === 7 ? null : first.repOutTarget };
}

function rule(setup: SbsSetup, type: "sbs_reps" | "carry_load"): ProgressionRuleV1 {
  const main = type === "sbs_reps";
  return {
    version: 1, condition: { type }, skipPolicy: "hold", partialPolicy: "hold",
    action: { variable: main ? "trainingMax" : "load", operation: main ? "percent" : "add", amount: 0,
      unit: setup.unit, rounding: { mode: "nearest", quantum: setup.rounding }, timing: "per_exposure" },
  };
}

function accessory(setup: SbsSetup, item: SbsAccessory, supersetGroup: string): ProgramExerciseV1 {
  const key = SBS_PREFIX + item.key;
  return {
    ...createExercise(item.name.trim()), historyKey: key, progressionKey: key, supersetGroup, trainingMax: 0,
    baseLoad: item.bodyweight ? 0 : setup.loads[item.key] ?? 0,
    rule: item.bodyweight ? null : rule(setup, "carry_load"),
    sets: Array.from({ length: 3 }, () => ({
      ...createSet(), restSeconds: 0, repMin: item.min, repMax: item.max, loadMode: item.bodyweight ? "bodyweight" : "working",
    })),
  };
}

function validateAccessories(groups: SbsAccessory[][], keys: Set<string>, mainName: string) {
  if (groups.flat().length > MAX_ACCESSORIES) throw new Error("Choose up to eight accessories per day.");
  const names = new Set([mainName.toLowerCase()]);
  for (const group of groups) {
    if (group.length !== 1 && group.length !== 2) throw new Error("Use one exercise or a pair for each accessory group.");
    for (const item of group) {
      const name = item.name.trim().toLowerCase();
      if (!item.key || keys.has(item.key) || names.has(name) || !name || name.length > 140) {
        throw new Error("Choose a distinct name for each lift on " + mainName + " day.");
      }
      names.add(name);
      keys.add(item.key);
    }
  }
}

export function buildSbsProgram(setup: SbsSetup): ProgramDocumentV1 {
  const { block, unit, startDate, weekdays, maxes } = setup;
  if (weekdays.length !== 3 || new Set(weekdays).size !== 3) throw new Error("Choose three different training days.");
  const accessories = setup.accessories ?? defaultAccessories();
  const keys = new Set<string>(SBS_DAYS.map(day => day.key));
  for (const day of SBS_DAYS) {
    if (!Number.isFinite(maxes[day.key]) || !(maxes[day.key]! > 0) || maxes[day.key]! > 10_000) throw new Error("Enter a positive training max for " + day.name + ".");
    validateAccessories(accessories[day.key], keys, day.name);
  }

  const name = sbsName(block);
  const document: ProgramDocumentV1 = {
    schemaVersion: 1, name, description: "Three days a week with a final rep-out and a seventh-week deload.",
    unit, cycles: 1, startDate, weekdays: [...weekdays],
    weeks: Array.from({ length: 7 }, (_, i) => {
      const { reps, target, percent } = sbsWeek(block, i + 1);
      return {
        ...createWeek("Week " + (i + 1)), block: name, deload: target === null,
        days: SBS_DAYS.map(day => {
          const key = SBS_PREFIX + day.key;
          const main: ProgramExerciseV1 = {
            ...createExercise(day.name), historyKey: key, progressionKey: key, rule: rule(setup, "sbs_reps"),
            baseLoad: 0, trainingMax: maxes[day.key]!,
            sets: Array.from({ length: 5 }, (_, index) => {
              const repOut = index === 4 && target !== null;
              const count = repOut ? target : reps;
              return { ...createSet(), restSeconds: 0, repMin: count, repMax: count, role: repOut ? "amrap" : "work", loadMode: "percent", load: percent };
            }),
          };
          let pairIndex = 0;
          const assistance = accessories[day.key].flatMap(group => {
            const label = group.length === 2 ? String.fromCharCode(65 + pairIndex++) : "";
            return group.map(item => accessory(setup, item, label));
          });
          return { ...createDay(day.name), exercises: [main, ...assistance] };
        }),
      };
    }),
  };
  const [issue] = validateDocument(document);
  if (issue) throw new Error(issue.message);
  return document;
}
