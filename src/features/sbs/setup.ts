import { revisedSbsLifts } from "./revisions";
import { db } from "@/lib/db";
import { getSettingNumber } from "@/lib/auth";
import { userDateKey } from "@/lib/user-date";
import type { ProgramDocumentV1 } from "@/features/program-editor/document";
import type { ProgressionState } from "@/features/program-editor/progression";
import { dateKeyPlus } from "@/features/programs/occurrences";
import { SBS_DAYS, SBS_PREFIX, sbsName, type SbsKey, type SbsSetup, type SbsAccessory, type SbsAccessoriesByDay } from "./plan";

const aliases: Record<SbsKey, string[]> = {
  squat: ["squat", "back squat", "barbell back squat", "barbell squat"],
  bench: ["bench", "bench press", "barbell bench press", "barbell bench"],
  deadlift: ["deadlift", "conventional deadlift", "barbell deadlift"],
};

// Legacy runs are in pounds. Do not suggest the editor's generic placeholder
// training max, or a bodyweight/working-load exercise's compatibility value.
function firstBlock(userId: number, startDate: string): SbsSetup {
  const rows = db.prepare(`
    SELECT lower(trim(e.name)) AS name, m.expected_max AS trainingMax
    FROM program_runs r
    JOIN program_run_expected_maxes m ON m.program_run_id = r.id
    JOIN program_definition_days d ON d.program_definition_id = r.program_definition_id
    JOIN program_definition_exercises e ON e.program_definition_day_id = d.id AND e.stable_key = m.shared_exercise_key
    WHERE r.user_id = ? AND r.editor_version_id IS NULL AND r.archived_at IS NULL
      AND d.archived_at IS NULL AND e.archived_at IS NULL AND e.category = 'main'
      AND e.progression_type != 'bodyweight' AND m.expected_max > 0
    ORDER BY m.updated_at DESC, r.id DESC
  `).all(userId) as { name: string; trainingMax: number }[];
  const maxes: SbsSetup["maxes"] = {};
  for (const { key } of SBS_DAYS) {
    const match = rows.find(row => aliases[key].includes(row.name));
    // The legacy form used 100 when no max was provided. Require confirmation by re-entry.
    if (match && match.trainingMax !== 100 && match.trainingMax <= 10_000) maxes[key] = match.trainingMax;
  }
  const rounding = getSettingNumber(userId, "rounding", 2.5);
  return { block: 1, unit: "lb", rounding: rounding > 0 ? rounding : 2.5, startDate, weekdays: [1,3,5], maxes, loads: {} };
}

type PriorRun = {
  run_id: number; program_id: number; status: string; schedule_weekdays: string;
  document_json: string; trainedToday: number;
};

export function getSbsSetup(userId: number): SbsSetup {
  const today = userDateKey(userId);
  const prior = db.prepare(`
    SELECT v.run_id, v.program_id, v.document_json, r.status, r.schedule_weekdays,
      EXISTS (SELECT 1 FROM sessions s WHERE s.program_id = v.program_id AND s.date = ? AND s.completed = 1) AS trainedToday
    FROM program_runs r
    JOIN program_editor_versions v ON v.id = r.editor_version_id AND v.user_id = r.user_id AND v.run_id = r.id
    JOIN programs p ON p.id = v.program_id AND p.user_id = r.user_id AND p.program_run_id = r.id
    WHERE r.user_id = ? AND r.archived_at IS NULL AND r.status IN ('active','paused','completed')
      AND json_extract(v.document_json, '$.weeks[0].days[0].exercises[0].progressionKey') = ?
    ORDER BY r.status = 'active' DESC, r.status = 'paused' DESC, r.id DESC LIMIT 1
  `).get(today, userId, SBS_PREFIX + "squat") as PriorRun | undefined;
  if (!prior) return firstBlock(userId, today);
  const doc = JSON.parse(prior.document_json) as ProgramDocumentV1;
  const first = doc.weeks[0];
  const block = ([1,2,3] as const).find(num => first.block === sbsName(num));
  if (!block || doc.weeks.length !== 7 || !SBS_DAYS.every(({ key }, i) => {
    const main = first.days[i]?.exercises[0];
    return main?.progressionKey === SBS_PREFIX + key && main.rule?.condition.type === "sbs_reps";
  })) return firstBlock(userId, today);

  const rows = db.prepare("SELECT progression_key, state_json FROM program_editor_progression_state WHERE run_id = ?")
    .all(prior.run_id) as { progression_key: string; state_json: string }[];
  const states = new Map(rows.map(row => [row.progression_key, JSON.parse(row.state_json) as ProgressionState]));
  const maxes: SbsSetup["maxes"] = {};
  const revised = revisedSbsLifts(userId, prior.run_id);
  const unit = revised.get(SBS_PREFIX + "squat")?.unit ?? doc.unit;
  function current(key: string, variable: "trainingMax" | "load") {
    const revision = revised.get(key);
    const value = (revision?.state ?? states.get(key))?.[variable];
    if (!value || unit === (revision?.unit ?? doc.unit)) return value;
    return unit === "lb" ? value / 0.45359237 : value * 0.45359237;
  }
  const loads: Record<string, number> = {};
  const accessories = {} as SbsAccessoriesByDay;
  for (const [i, { key }] of SBS_DAYS.entries()) {
    const [main, ...extras] = first.days[i].exercises;
    maxes[key] = current(main.progressionKey, "trainingMax") ?? main.trainingMax;
    const groups: SbsAccessory[][] = [];
    let lastGroup = "";
    for (const extra of extras) {
      const revision = revised.get(extra.progressionKey)?.set;
      const set = revision?.editor.set ?? extra.sets[0];
      const accessoryKey = extra.progressionKey.slice(SBS_PREFIX.length);
      const bodyweight = set.loadMode === "bodyweight";
      const load = current(extra.progressionKey, "load") ?? extra.baseLoad;
      if (!bodyweight && load > 0) loads[accessoryKey] = load;
      const item = { key: accessoryKey, name: revision?.exercise_name ?? extra.name, min: set.repMin, max: set.repMax, bodyweight };
      const group = revision ? revision.superset_group ?? "" : extra.supersetGroup;
      if (group && group === lastGroup && groups.at(-1)?.length === 1) groups.at(-1)!.push(item);
      else groups.push([item]);
      lastGroup = group;
    }
    accessories[key] = groups;
  }
  const completed = prior.status === "completed";
  const schedule = JSON.parse(prior.schedule_weekdays) as number[];
  return {
    block: completed ? (block === 1 ? 2 : block === 2 ? 3 : 1) : block,
    ...(completed ? { previousProgramId: prior.program_id } : { activeProgramId: prior.program_id, paused: prior.status === "paused" }),
    startDate: completed && prior.trainedToday ? dateKeyPlus(today, 1) : today,
    weekdays: schedule.length === 3 ? schedule : doc.weekdays,
    unit, rounding: first.days[0].exercises[0].rule!.action.rounding.quantum,
    maxes, loads, accessories,
  };
}
