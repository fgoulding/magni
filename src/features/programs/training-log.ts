import { revisedSbsLifts } from "@/features/sbs/revisions";
import { SBS_PREFIX } from "@/features/sbs/identity";
import { db } from "@/lib/db";

export type UserTrainingHistoryRow = Readonly<{
  id: number;
  date: string;
  status: "completed" | "skipped";
  program_name: string;
  day_name: string;
  week_number: number;
  set_count: number;
  total_reps: number;
  tonnage: number;
}>;

export function getUserTrainingHistory(
  userId: number,
  { limit = 100 }: { limit?: number } = {},
): UserTrainingHistoryRow[] {
  return db
    .prepare(
      `
        SELECT
          s.id,
          s.date,
          s.status,
          COALESCE(NULLIF(s.program_name, ''), p.name, '') AS program_name,
          COALESCE(NULLIF(s.day_name, ''), d.name, '') AS day_name,
          s.week_number,
          COUNT(ss.id) AS set_count,
          COALESCE(SUM(COALESCE(ss.actual_reps, 0)), 0) AS total_reps,
          COALESCE(SUM(COALESCE(ss.actual_reps, 0) * COALESCE(ss.actual_weight, ss.calculated_weight, 0)), 0) AS tonnage
        FROM sessions s
        LEFT JOIN session_sets ss ON ss.session_id = s.id
        LEFT JOIN programs p ON p.id = s.program_id
        LEFT JOIN days d ON d.id = s.day_id
        WHERE s.user_id = ?
          AND s.status IN ('completed', 'skipped')
        GROUP BY s.id
        ORDER BY s.date DESC, s.id DESC
        LIMIT ?
      `,
    )
    .all(userId, limit) as UserTrainingHistoryRow[];
}

export type LatestTrainingMax = Readonly<{ name: string; trainingMax: number; unit?: "kg" | "lb" }>;

/**
 * Latest training max per exercise name across all of a user's runs. Lifts are
 * matched across programs by name (the per-exercise stable key is randomized per
 * program), so variant/renamed lifts are tracked separately. Powers the Training
 * Maxes view and the carry-over of maxes into a newly created program.
 */
export function getLatestTrainingMaxes(userId: number): LatestTrainingMax[] {
  const rows = db
    .prepare(
      `
        SELECT name, training_max AS trainingMax, unit, runId, stableKey
        FROM (
          SELECT
            pde.name AS name, pr.id AS runId, prx.shared_exercise_key AS stableKey,
            COALESCE(json_extract(state.state_json, '$.trainingMax'), prx.expected_max) AS training_max,
            json_extract(v.document_json, '$.unit') AS unit,
            ROW_NUMBER() OVER (
              PARTITION BY LOWER(TRIM(pde.name))
              ORDER BY prx.updated_at DESC, prx.program_run_id DESC
            ) AS rn
          FROM program_run_expected_maxes prx
          JOIN program_runs pr ON pr.id = prx.program_run_id
          JOIN program_definition_days d ON d.program_definition_id = pr.program_definition_id
          JOIN program_definition_exercises pde ON pde.program_definition_day_id = d.id
            AND pde.stable_key = prx.shared_exercise_key
          LEFT JOIN program_editor_versions v ON v.id = pr.editor_version_id AND v.user_id = pr.user_id
          LEFT JOIN program_editor_progression_state state ON state.run_id = pr.id AND state.progression_key = prx.shared_exercise_key
          WHERE pr.user_id = ? AND pde.archived_at IS NULL AND d.archived_at IS NULL
            AND (pr.editor_version_id IS NULL OR json_extract(state.state_json, '$.trainingMax') > 0)
        )
        WHERE rn = 1
        ORDER BY name COLLATE NOCASE
      `,
    )
    .all(userId) as (LatestTrainingMax & { runId: number; stableKey: string })[];
  const revisions = new Map<number, ReturnType<typeof revisedSbsLifts>>();
  return rows.map(({ name, trainingMax, unit, runId, stableKey }) => {
    if (stableKey.startsWith(SBS_PREFIX)) {
      if (!revisions.has(runId)) revisions.set(runId, revisedSbsLifts(userId, runId));
      const latest = revisions.get(runId)!.get(stableKey);
      if (latest) { trainingMax = latest.state.trainingMax; unit = latest.unit; }
    }
    return unit === "kg" ? { name, trainingMax, unit } : { name, trainingMax };
  });
}
