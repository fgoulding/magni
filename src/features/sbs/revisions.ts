import { db } from "@/lib/db";
import type { EditorPrescriptionSet } from "@/features/program-editor/repository";
import type { ProgressionState } from "@/features/program-editor/progression";

type Revision = { preview_json: string };
type RevisedLift = { state: ProgressionState; unit: "kg" | "lb"; set: EditorPrescriptionSet };

// A remaining-block edit may branch the live state under a revision key.
// One-workout overrides and changes to the reusable definition intentionally
// do not participate. The recorded preview also survives later one-off edits.
export function revisedSbsLifts(userId: number, runId: number) {
  const rows = db.prepare(`
    SELECT rev.preview_json FROM program_editor_revisions rev
    JOIN programs p ON p.id = rev.program_id AND p.user_id = rev.user_id
    WHERE p.user_id = ? AND p.program_run_id = ? AND rev.scope = 'remaining_block'
    ORDER BY rev.id DESC
  `).iterate(userId, runId) as IterableIterator<Revision>;
  const result = new Map<string, RevisedLift>();
  const read = db.prepare("SELECT state_json FROM program_editor_progression_state WHERE run_id = ? AND progression_key = ?");
  for (const row of rows) {
    const { affected } = JSON.parse(row.preview_json) as { affected: { after: EditorPrescriptionSet[] }[] };
    for (const workout of affected.reverse()) {
      for (const set of workout.after) {
        const { editor } = set;
        if (editor.set.role === "warmup") continue;
        const key = editor.definitionProgressionKey ?? editor.progressionKey;
        if (result.has(key)) continue;
        const state = read.get(runId, editor.progressionKey) as { state_json: string } | undefined;
        if (state) result.set(key, { state: JSON.parse(state.state_json), unit: editor.unit, set });
      }
    }
  }
  return result;
}
