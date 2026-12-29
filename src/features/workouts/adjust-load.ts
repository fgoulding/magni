import { db } from "@/lib/db";
import { resolveEditorSetPrescription } from "@/features/program-editor/prescription";
import { validateProgressionRule, type ProgressionState } from "@/features/program-editor/progression";
import type { EditorSetMetadata } from "@/features/program-editor/repository";
import { mutation, WorkoutError } from "./history-service";

type Revisions = { sessionRevision: number; stateRevision: number };
export type LoadAdjustment = Revisions & { setId: number; scope: "today" | "max"; value: number; requestId: string };
type LoadRow = {
  id: number; training_max: number; calculated_weight: number; actual_reps: number | null;
  actual_weight: number | null; editor_json: string;
};
export type LoadSnapshot = Revisions & { trainingMax: number; sets: LoadRow[] };

function validId(id: number) {
  return Number.isSafeInteger(id) && id > 0;
}

function readLift(userId: number, sessionId: number, setId: number) {
  if (!validId(sessionId) || !validId(setId)) throw new WorkoutError(400, "Choose a set in this workout.");
  const session = db.prepare(`SELECT s.program_run_id, s.status, s.completed, s.revision, r.editor_version_id
    FROM sessions s LEFT JOIN program_runs r ON r.id=s.program_run_id AND r.user_id=s.user_id
    WHERE s.user_id=? AND s.id=?`).get(userId, sessionId) as {
      program_run_id: number; status: string; completed: number; revision: number; editor_version_id: number | null;
    } | undefined;
  if (!session) throw new WorkoutError(404, "Workout not found.");
  if (session.status !== "in_progress" || session.completed) throw new WorkoutError(409, "This workout is no longer in progress.");

  // The user supplies one set ID. Resolve its progression identity from this session's frozen rows.
  const first = db.prepare("SELECT shared_exercise_key FROM session_sets WHERE session_id=? AND id=?")
    .get(sessionId, setId) as { shared_exercise_key: string | null } | undefined;
  if (!first) throw new WorkoutError(404, "Set not found in this workout.");
  const key = first.shared_exercise_key;
  const runId = session.program_run_id;
  if (!key || !session.editor_version_id) throw new WorkoutError(409, "This exercise does not support weight adjustments.");
  const rows = db.prepare(`SELECT id, training_max, calculated_weight, actual_reps, actual_weight, editor_json
    FROM session_sets WHERE session_id=? AND shared_exercise_key=? ORDER BY set_number,id`).all(sessionId, key) as LoadRow[];
  const metadata = rows.map(row => JSON.parse(row.editor_json) as EditorSetMetadata);
  const lead = metadata[0];
  if (!lead?.exerciseId || lead.rule?.condition.type !== "sbs_reps" || validateProgressionRule(lead.rule).length ||
      metadata.some(meta => !meta || meta.versionId !== session.editor_version_id || meta.progressionKey !== key ||
        meta.exerciseId !== lead.exerciseId || meta.unit !== lead.rule!.action.unit || (meta.set?.role !== "warmup" && meta.set?.loadMode !== "percent") ||
        JSON.stringify(meta.rule) !== JSON.stringify(lead.rule))) {
    throw new WorkoutError(409, "This exercise does not support weight adjustments.");
  }
  const stored = db.prepare("SELECT state_json, revision FROM program_editor_progression_state WHERE run_id=? AND progression_key=?")
    .get(runId, key) as { state_json: string; revision: number } | undefined;
  if (!stored) throw new WorkoutError(409, "Training max unavailable. Reload this workout.");
  const state = JSON.parse(stored.state_json) as ProgressionState;
  const snapshot: LoadSnapshot = { sets: rows, trainingMax: state.trainingMax, sessionRevision: session.revision, stateRevision: stored.revision };
  return { runId, key, state, snapshot, metadata };
}

export function getLoadAdjustment(userId: number, sessionId: number, setId: number) {
  return db.transaction(() => readLift(userId, sessionId, setId).snapshot)();
}

export function adjustLoad(userId: number, sessionId: number, input: LoadAdjustment) {
  const { scope, value, requestId, setId, sessionRevision, stateRevision } = input;
  if ((scope !== "today" && scope !== "max") || !Number.isFinite(value) || value <= 0 || value > 10000)
    throw new WorkoutError(400, "Choose an adjustment and enter a weight above 0 and at most 10,000.");
  if (typeof requestId !== "string" || !Number.isSafeInteger(sessionRevision) || !Number.isSafeInteger(stateRevision))
    throw new WorkoutError(400, "Open Adjust weight again to refresh the saved values.");

  return mutation(userId, requestId, { action: "adjust_load", sessionId, setId, scope, value, sessionRevision, stateRevision }, () => {
    const { runId, key, state, snapshot, metadata } = readLift(userId, sessionId, setId);
    if (snapshot.sessionRevision !== sessionRevision || snapshot.stateRevision !== stateRevision)
      throw new WorkoutError(409, "This workout or training max changed. Reload before adjusting the weight.");
    const remaining = snapshot.sets.filter((row, index) => row.actual_reps === null && metadata[index].set.role !== "warmup");
    if (!remaining.length && scope === "today") throw new WorkoutError(409, "All sets of this lift are already saved.");

    if (scope === "max") {
      state.trainingMax = value;
      db.prepare(`UPDATE program_editor_progression_state SET state_json=?, revision=revision+1, updated_at=datetime('now')
        WHERE run_id=? AND progression_key=?`).run(JSON.stringify(state), runId, key);
      db.prepare(`INSERT INTO program_run_expected_maxes(program_run_id, shared_exercise_key, expected_max) VALUES (?,?,?)
        ON CONFLICT(program_run_id, shared_exercise_key) DO UPDATE SET expected_max=excluded.expected_max, updated_at=datetime('now')`)
        .run(runId, key, value);
    }
    const update = db.prepare("UPDATE session_sets SET training_max=?, calculated_weight=?, editor_json=? WHERE id=? AND session_id=?");
    snapshot.sets.forEach((row, index) => {
      if (row.actual_reps !== null || metadata[index].set.role === "warmup") return;
      const meta = metadata[index];
      meta.adjustment = {
        scope, requestId, value,
        originalWeight: meta.adjustment?.originalWeight ?? row.calculated_weight,
        originalMax: meta.adjustment?.originalMax ?? row.training_max,
      };
      row.calculated_weight = scope === "today" ? value : resolveEditorSetPrescription({ ...meta, state }).weight;
      if (scope === "max") row.training_max = value;
      row.editor_json = JSON.stringify(meta);
      update.run(row.training_max, row.calculated_weight, row.editor_json, row.id, sessionId);
    });
    db.prepare("UPDATE sessions SET revision=revision+1 WHERE id=?").run(sessionId);
    return { ...snapshot, sessionRevision: sessionRevision + 1, stateRevision: stateRevision + Number(scope === "max"), trainingMax: state.trainingMax };
  });
}
