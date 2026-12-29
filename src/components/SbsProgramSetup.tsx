"use client";

import { ChevronDown } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { validateDocument } from "@/features/program-editor/document";
import { roundProgressionValue } from "@/features/program-editor/progression";
import {
  buildSbsProgram, defaultAccessories, SBS_DAYS, sbsName, sbsWeek,
  type SbsKey, type SbsSetup,
} from "@/features/sbs/plan";
import { parseDateKey } from "@/lib/date-key";
import { SbsAccessories } from "./SbsAccessories";
import { finishProgramCreation, ProgramCreationHttpError, type ProgramCreationAttempt } from "./simple-program-creation";

const weekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const field = "touch-target w-full min-w-0 rounded-xl border border-line bg-surface px-2 text-base font-medium focus:border-brand";
type Unit = SbsSetup["unit"];

function workoutDates(start: string, days: number[]) {
  const dates: string[] = [];
  if (!parseDateKey(start) || days.length !== 3) return dates;
  const date = new Date(`${start}T12:00:00Z`);
  for (let i = 0; i < 7; i++) {
    if (days.includes(date.getUTCDay())) {
      dates.push(date.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" }));
    }
    date.setUTCDate(date.getUTCDate() + 1);
  }
  return dates;
}

function convert(value: number, from: Unit, to: Unit) {
  if (from === to) return value;
  return from === "lb" ? value * 0.45359237 : value / 0.45359237;
}

function readAttempt(key: string): ProgramCreationAttempt | null {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const saved: ProgramCreationAttempt = JSON.parse(raw);
    if (saved.destination === "program" && /^[a-f0-9-]{36}$/i.test(saved.id)
      && (saved.revision === null || Number.isSafeInteger(saved.revision) && saved.revision > 0)
      && (saved.programId === null || Number.isSafeInteger(saved.programId) && saved.programId > 0)
      && !validateDocument(saved.document).length) return saved;
  } catch { /* Private browsing can disable storage. */ }
  return null;
}

function storeAttempt(key: string, attempt: ProgramCreationAttempt | null) {
  try {
    if (attempt) sessionStorage.setItem(key, JSON.stringify(attempt));
    else sessionStorage.removeItem(key);
  } catch { /* The current page retains the attempt in memory. */ }
}

export function SbsProgramSetup({ setup, userId }: { setup: SbsSetup; userId: number }) {
  const router = useRouter();
  const [start, setStart] = useState(setup.startDate);
  const [days, setDays] = useState(setup.weekdays);
  const [unit, setUnit] = useState(setup.unit);
  const [edits, setEdits] = useState<Partial<Record<SbsKey, { unit: Unit; text: string }>>>({});
  const [accessories, setAccessories] = useState(() => setup.accessories ?? defaultAccessories());
  const [editing, setEditing] = useState<Partial<Record<SbsKey, boolean>>>({});
  const [error, setError] = useState("");
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [alreadyScheduled, setAlreadyScheduled] = useState(false);
  const [retry, setRetry] = useState<ProgramCreationAttempt | null>(null);
  const pending = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  const storageKey = "magni.sbs-start.v1." + userId;
  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      setRetry(readAttempt(storageKey));
      setReady(true);
    });
    return () => { cancelled = true; };
  }, [storageKey]);

  const dates = setup.activeProgramId ? [] : workoutDates(start, days);
  const active = !!setup.activeProgramId;
  const locked = active || busy || !ready;
  const pendingDay = SBS_DAYS.find(day => editing[day.key]);
  const first = sbsWeek(setup.block, 1);
  const rounding = unit === setup.unit ? setup.rounding : unit === "kg" ? 2.5 : 5;
  // Keep each value in its original unit until edited. Toggling units or rounding
  // a suggestion for display must never change an earned training max.
  const maxes: SbsSetup["maxes"] = {};
  for (const { key } of SBS_DAYS) {
    const edit = edits[key];
    const raw = edit ? Number(edit.text) : setup.maxes[key];
    if (raw && Number.isFinite(raw)) maxes[key] = convert(raw, edit?.unit ?? setup.unit, unit);
  }
  const loads = unit === setup.unit ? setup.loads : Object.fromEntries(
    Object.entries(setup.loads).map(([key, load]) => [key, Number(convert(load, setup.unit, unit).toFixed(2))]),
  );

  function showError(message: string, id = "setup-error") {
    setError(message);
    requestAnimationFrame(() => form.current?.querySelector<HTMLElement>("#" + id)?.focus());
  }

  async function submit() {
    if (pending.current || !ready || (!retry && (active || pendingDay))) return;
    setError("");
    let attempt = retry;
    if (!attempt) {
      if (!parseDateKey(start)) return showError("Choose a start date.", "start-date");
      if (days.length !== 3) return showError("Choose exactly 3 training days.", "training-days");
      for (const { key, name } of SBS_DAYS) {
        const max = maxes[key];
        if (!max || max <= 0 || max > 10_000) return showError("Enter a positive training max up to 10,000 for " + name + ".", key);
      }
      try {
        const document = buildSbsProgram({
          ...setup, unit, rounding, startDate: start, weekdays: days, maxes, loads, accessories,
        });
        attempt = { id: crypto.randomUUID(), revision: null, programId: null, destination: "program", document };
      } catch (cause) {
        return showError(cause instanceof Error ? cause.message : "Review your setup.");
      }
    }

    pending.current = true;
    setBusy(true);
    storeAttempt(storageKey, attempt);
    try {
      await finishProgramCreation(attempt);
      storeAttempt(storageKey, null);
      router.push("/programs");
      router.refresh();
    } catch (cause) {
      pending.current = false;
      setBusy(false);
      if (cause instanceof ProgramCreationHttpError && cause.status === 409 && cause.code === "sbs_already_active") {
        storeAttempt(storageKey, null);
        setRetry(null);
        setAlreadyScheduled(true);
        router.refresh();
        return;
      }
      if (cause instanceof ProgramCreationHttpError && cause.status === 410) {
        storeAttempt(storageKey, null);
        setRetry(null);
        return showError("This draft was deleted. Review the plan before starting again.");
      }
      storeAttempt(storageKey, attempt);
      setRetry({ ...attempt });
      showError((cause instanceof Error ? cause.message : "Could not start the program.") + " Retry to finish safely.");
    }
  }

  if (alreadyScheduled) {
    return (
      <section className="card p-4">
        <h1 className="display text-2xl">SBS Short</h1>
        <p role="alert" className="mt-2 text-sm text-muted">SBS Short is already scheduled. Your other setup is saved as a draft.</p>
        <Link href="/programs" className="touch-target inline-flex items-center font-semibold text-brand-strong">View programs</Link>
      </section>
    );
  }

  return (
    <form ref={form} noValidate onSubmit={event => { event.preventDefault(); void submit(); }}
      className="flex min-w-0 flex-col gap-3" onChange={() => setError("")}>
      <header>
        <h1 className="display text-3xl">{retry?.document.name ?? sbsName(setup.block)}</h1>
        <p className="mt-1 text-sm text-muted">3 days a week · 7 weeks · Week 7 is a deload</p>
      </header>
      {retry ? (
        <section className="card space-y-2 p-4">
          <h2 className="display text-xl">Finish starting your program</h2>
          <p className="text-sm text-muted">Your setup is saved for retry. You can finish without creating a second program.</p>
          <p className="text-sm font-semibold">{retry.document.startDate} · {retry.document.weekdays.map(day => weekdays[day].slice(0, 3)).join(" · ")}</p>
          {retry.revision !== null && (
            <Link href={`/programs/editor/${retry.id}`} className="touch-target inline-flex items-center text-sm font-semibold text-brand-strong">
              Review saved draft in workspace
            </Link>
          )}
        </section>
      ) : (
        <>
          {active ? (
            <Link href={setup.paused ? "/programs" : "/today"}
              className="touch-target inline-flex items-center justify-center rounded-xl bg-foreground font-semibold text-background">
              {setup.paused ? "Resume in Programs" : "Active program · Go to Today"}
            </Link>
          ) : (
            <fieldset disabled={locked} className="flex min-w-0 flex-col gap-3">
              <legend className="sr-only">Schedule</legend>
              <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_6rem] gap-3">
                <label className="flex min-w-0 flex-col gap-1 text-sm font-semibold">Start date
                  <input type="date" id="start-date" className={field} value={start} onChange={event => setStart(event.target.value)} />
                </label>
                <label className="flex min-w-0 flex-col gap-1 text-sm font-semibold">Units
                  <select className={field} value={unit} onChange={event => setUnit(event.target.value as Unit)}>
                    <option value="lb">lb</option><option value="kg">kg</option>
                  </select>
                </label>
              </div>
              <fieldset id="training-days" tabIndex={-1} className="min-w-0">
                <legend className="mb-1 text-sm font-semibold">Training days
                  {days.length !== 3 && <span className="ml-2 text-muted">Pick 3 · {days.length} selected</span>}
                </legend>
                <div className="grid grid-cols-4 gap-1 min-[360px]:grid-cols-7 min-[360px]:gap-[2px]">
                  {weekdays.map((name, day) => {
                    const selected = days.includes(day);
                    return (
                      <button key={name} type="button" aria-label={name} aria-pressed={selected}
                        className={`touch-target rounded-xl border text-sm font-semibold ${selected
                          ? "border-brand-line bg-brand-soft text-brand-strong" : "border-line bg-surface text-muted"}`}
                        onClick={() => {
                          setError("");
                          setDays(selected ? days.filter(value => value !== day) : [...days, day].sort());
                        }}>
                        {name.slice(0, 3)}
                      </button>
                    );
                  })}
                </div>
              </fieldset>
            </fieldset>
          )}
          <fieldset disabled={locked} className="min-w-0">
            <legend className="display text-xl">Training maxes ({unit})</legend>
            <p className="mt-0.5 text-sm leading-5 text-muted">
              {!active && setup.previousProgramId ? "Carried over from your last block. " : ""}
              Your final set adjusts next week’s weights.
            </p>
            <div className="mt-2 grid grid-cols-3 items-end gap-2">
              {SBS_DAYS.map(({ name, key }) => {
                const edit = edits[key];
                const max = maxes[key];
                return (
                  <label key={key} className="flex min-w-0 flex-col gap-1 text-sm font-semibold">
                    {name}
                    <input id={key} type="number" min="0" step="any" inputMode="decimal" placeholder="—"
                      className={field} aria-label={`${name} training max (${unit})`}
                      value={edit?.unit === unit ? edit.text : max ? Number(max.toFixed(2)) : ""}
                      onChange={event => setEdits({ ...edits, [key]: { text: event.target.value, unit } })} />
                  </label>
                );
              })}
            </div>
          </fieldset>
          <section aria-labelledby="preview-title">
            <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3">
              <h2 id="preview-title" className="display text-xl">{active ? "Sample week" : "Week 1"}</h2>
              {!active && <span className="text-sm text-muted">Tap a day to edit accessories</span>}
            </div>
            <div className="card divide-y divide-line">
              {SBS_DAYS.map(({ name, key }, index) => {
                const max = maxes[key];
                const weight = !active && max && max > 0 && max <= 10_000
                  ? roundProgressionValue(max * first.percent / 100, { mode: "nearest", quantum: rounding }) : null;
                const count = 1 + accessories[key].flat().length;
                return (
                  <details key={key} className="group/day">
                    <summary className="touch-target flex cursor-pointer list-none items-center gap-2 px-3 py-2">
                      <span className="min-w-0 flex-1">
                        <span className="block font-semibold">{name}</span>
                        <span className="block text-sm text-muted">
                          {dates[index] ?? `Day ${index + 1}`} · {count} {count === 1 ? "lift" : "lifts"}
                        </span>
                      </span>
                      <span className="font-semibold tabular-nums">
                        {weight === null ? `${first.percent}%` : `${weight} ${unit}`}
                      </span>
                      <ChevronDown size={18} className="shrink-0 text-muted group-open/day:rotate-180" aria-hidden="true" />
                    </summary>
                    <div className="min-w-0 px-3 pb-3">
                      <p className="mb-2 text-sm text-muted">4 × {first.reps} reps at {first.percent}%, then a final set aiming for {first.target} or more.</p>
                      <SbsAccessories dayKey={key} groups={accessories[key]} disabled={locked} loads={loads} unit={unit}
                        onChange={groups => setAccessories(current => ({ ...current, [key]: groups }))}
                        onEditingChange={value => setEditing(current => ({ ...current, [key]: value }))} />
                    </div>
                  </details>
                );
              })}
            </div>
          </section>
        </>
      )}
      {error && <p id="setup-error" role="alert" tabIndex={-1} className="rounded-xl border border-danger-line bg-danger-soft p-3 text-sm text-danger-ink">{error}</p>}
      {pendingDay && <p role="status" className="text-sm text-muted">Finish editing {pendingDay.name} day before starting.</p>}
      {(retry || !active) && (
        <button type="submit" disabled={!ready || busy || !!pendingDay}
          className="touch-target w-full rounded-xl bg-foreground px-4 py-3 font-semibold text-background disabled:opacity-50">
          {busy ? "Starting…" : retry ? "Retry start" : "Start program"}
        </button>
      )}
    </form>
  );
}
