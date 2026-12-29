"use client";

import { ChevronDown } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { resolveEditorSetPrescription } from "@/features/program-editor/prescription";
import type { LoadAdjustment, LoadSnapshot } from "@/features/workouts/adjust-load";
import { editorMetadata, readResponseJson, type WorkoutSet } from "./workout-card-utils";

type Props = {
  sessionId: number;
  sets: WorkoutSet[];
  blocked: boolean;
  busy: boolean;
  setAdjusting: (adjusting: boolean) => void;
  onUpdated: (sets: LoadSnapshot["sets"]) => void;
};

export function WorkoutLoadAdjustment(props: Props) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState("");
  return <div className="mb-1">
    <button ref={trigger} type="button" aria-expanded={open} aria-controls={id} disabled={props.busy}
      onClick={() => { setOpen(!open); setMessage(""); }}
      className="touch-target inline-flex items-center gap-1 rounded-xl text-sm font-semibold text-brand-strong transition-colors active:bg-surface-muted disabled:opacity-50">
      Adjust weight <ChevronDown size={16} aria-hidden="true" className={open ? "rotate-180" : ""} />
    </button>
    {message ? <span role="status" className="ml-2 text-xs text-muted">{message}</span> : null}
    <div id={id}>
      {open && (props.blocked ? <p className="pb-2 text-sm text-muted">Save your edits to this lift before adjusting its weight.</p> :
        <AdjustmentForm {...props} onApplied={message => {
          setOpen(false);
          setMessage(message);
          requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
        }} />)}
    </div>
  </div>;
}

function AdjustmentForm({ sessionId, sets, busy, onUpdated, setAdjusting, onApplied }: Props & { onApplied: (message: string) => void }) {
  const first = sets[0];
  const unit = editorMetadata(first)!.unit;
  const url = `/api/sessions/${sessionId}/adjust-load`;
  const [snapshot, setSnapshot] = useState<LoadSnapshot>();
  const [error, setError] = useState("");
  const [scope, setScope] = useState<LoadAdjustment["scope"]>("today");
  const [raw, setRaw] = useState("");
  const [retry, setRetry] = useState<LoadAdjustment>();
  const pending = sets.filter(set => set.actual_reps === null && editorMetadata(set)?.set.role !== "warmup");
  const initialWeight = pending[0]?.calculated_weight;

  // A different completed workout can advance the max while a started workout
  // keeps its old prescriptions. Fetch both revisions only when the user asks.
  useEffect(() => {
    let active = true;
    async function load() {
      const response = await fetch(`${url}?setId=${first.id}`, { cache: "no-store" });
      const body = await readResponseJson<LoadSnapshot & { error?: string }>(response);
      if (!active) return;
      if (!response.ok || !body?.sets?.length) {
        setError(body?.error ?? "Could not load the current max. Reopen Adjust weight to retry.");
        return;
      }
      setSnapshot(body);
      setScope(initialWeight === undefined ? "max" : "today");
      setRaw(String(initialWeight ?? body.trainingMax));
    }
    load().catch(() => { if (active) setError("Could not load the current max. Reopen Adjust weight to retry."); });
    return () => { active = false; };
  }, [url, first.id, initialWeight]);

  if (!snapshot) return error ? <p role="alert" className="pb-2 text-sm text-danger-ink">{error}</p>
    : <p role="status" className="pb-2 text-sm text-muted">Loading current max…</p>;
  if (snapshot.sets.length !== sets.length || snapshot.sets.some(saved => {
    const row = sets.find(set => set.id === saved.id);
    return !row || saved.actual_reps !== row.actual_reps || saved.actual_weight !== row.actual_weight ||
      saved.calculated_weight !== row.calculated_weight || saved.editor_json !== row.editor_json;
  })) return <p role="alert" className="pb-2 text-sm text-danger-ink">This lift changed. Reload the workout before adjusting its weight.</p>;

  const value = Number(raw);
  const valid = Number.isFinite(value) && value > 0 && value <= 10000;
  const today = scope === "today";
  const previews = valid ? pending.map(row => {
    if (today) return value;
    const meta = editorMetadata(row)!;
    return resolveEditorSetPrescription({ ...meta, state: { ...meta.prescribedState!, trainingMax: value } }).weight;
  }) : [];
  const summary = [...new Set(previews)].map(weight => `${weight} ${unit}`).join(", ");
  const { sessionRevision, stateRevision } = snapshot;
  async function apply() {
    const change = retry ?? { scope, value, setId: first.id, requestId: crypto.randomUUID(), sessionRevision, stateRevision };
    setAdjusting(true);
    setError("");
    try {
      const response = await fetch(url, {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(change),
      });
      const body = await readResponseJson<LoadSnapshot & { error?: string }>(response);
      if (!response.ok && response.status < 500) {
        setError(body?.error ?? "Could not adjust this weight.");
        return;
      }
      if (!response.ok || !body?.sets?.length || body.sessionRevision !== sessionRevision + 1) throw new Error();
      onUpdated(body.sets);
      onApplied(today ? `${value} ${unit} today only` : `Max set to ${value} ${unit}`);
    } catch {
      setRetry(change);
      setError("Could not confirm this change. Tap Apply to retry.");
    } finally {
      setAdjusting(false);
    }
  }
  return <div className="mb-3 space-y-2 rounded-xl bg-surface-muted p-3">
    {pending.length > 0 && <div role="group" aria-label="Apply weight change to" className="flex flex-wrap gap-1">
      {(["today", "max"] as const).map(choice => <button key={choice} type="button" aria-pressed={scope === choice}
        onClick={() => {
          if (choice === scope) return;
          setScope(choice);
          setRaw(String(choice === "today" ? initialWeight : snapshot.trainingMax));
          setRetry(undefined);
          setError("");
        }}
        className="touch-target grow rounded-xl border border-transparent px-2 text-sm font-semibold text-muted transition-colors aria-pressed:border-brand-line aria-pressed:bg-brand-soft aria-pressed:text-brand-strong">
        {choice === "today" ? "Today only" : "Change training max"}
      </button>)}
    </div>}
    <div className="flex flex-wrap items-end gap-2">
      <label className="min-w-0 flex-[1_1_8rem] text-xs font-semibold text-muted">
        {today ? "Working weight" : "Training max"} ({unit})
        <input type="number" inputMode="decimal" min="0" max="10000" step="any" value={raw}
          onChange={event => { setRaw(event.target.value); setRetry(undefined); setError(""); }}
          className="touch-target mt-1 w-full rounded-xl border border-line bg-surface px-3 py-2 text-base text-foreground focus:border-brand" />
      </label>
      <button type="button" disabled={!valid || busy} onClick={apply}
        className="touch-target rounded-xl bg-foreground px-4 text-sm font-semibold text-background transition-colors active:opacity-90 disabled:opacity-50">Apply</button>
    </div>
    <p aria-live="polite" className="text-sm text-muted">
      {!valid ? "Enter a weight above 0 and at most 10,000."
        : !pending.length ? "Changes future workouts only. Saved sets stay as logged."
          : `${pending.length} remaining ${pending.length === 1 ? "set" : "sets"} at ${summary}. ${today ? "Your max stays the same." : "Future workouts use this max."}`}
    </p>
    {error && <p role="alert" className="text-sm text-danger-ink">{error}</p>}
  </div>;
}
