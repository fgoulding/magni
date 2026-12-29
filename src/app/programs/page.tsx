import Link from "next/link";
import { CalendarDays, ChevronRight, Copy, Dumbbell, Trash2 } from "lucide-react";
import { redirect } from "next/navigation";
import { DeleteButton } from "@/components/DeleteButton";
import { ProgramDraftList } from "@/components/ProgramDraftList";
import { ProgramActiveToggle } from "@/components/ProgramActiveToggle";
import { ProgramHoldDialog } from "@/components/ProgramHoldForm";
import { TrainingMaxesModal } from "@/components/TrainingMaxesModal";
import {
  getLatestTrainingMaxes,
  getProgramLibrary,
  type ProgramLibraryItem,
} from "@/features/programs/program-service";
import { listEditorDrafts } from "@/features/program-editor/repository";
import { getSbsSetup } from "@/features/sbs/setup";
import { requireUser } from "@/lib/auth";

const WEEKDAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function parseScheduleWeekdays(value: string): number[] {
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((day): day is number => Number.isInteger(day) && day >= 0 && day <= 6);
  } catch {
    return [];
  }
}

function scheduleText(program: ProgramLibraryItem): string {
  if (program.schedule_mode !== "scheduled") return "Unscheduled";
  const labels = parseScheduleWeekdays(program.schedule_weekdays).map((day) => WEEKDAY_LABELS[day]);
  return labels.length > 0 ? labels.join(" · ") : "Unscheduled";
}

function sourceLabel(program: ProgramLibraryItem): string {
  if (program.source_type === "shared") return "Shared";
  if (program.source_type === "default") return "Default";
  return "Custom";
}

function renderProgramCard(program: ProgramLibraryItem, draftId?: string, paused = false) {
  const active = program.is_active === 1;
  const hold = program.active_hold_id && program.active_hold_start_date && program.active_hold_end_date
    ? {
        id: program.active_hold_id,
        startDate: program.active_hold_start_date,
        endDate: program.active_hold_end_date,
        reason: program.active_hold_reason ?? "",
      }
    : null;
  const weeks = program.num_weeks;
  const days = parseScheduleWeekdays(program.schedule_weekdays).length;
  return (
    <article key={program.id} className="card overflow-hidden">
      <div className="p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="display truncate text-2xl">{program.name}</h3>
            <p className="mt-1 text-sm text-muted">
              {draftId && program.schedule_mode === "scheduled"
                ? `${weeks} week${weeks === 1 ? "" : "s"} · ${days} day${days === 1 ? "" : "s"} a week`
                : `${program.day_count} day${program.day_count === 1 ? "" : "s"} · ${program.lift_count} lifts`}
            </p>
          </div>
          {program.source_type === "shared" || program.source_type === "default" ? (
            <span className="shrink-0 rounded-full bg-surface-muted px-2.5 py-1 text-xs font-semibold text-muted">
              {sourceLabel(program)}
            </span>
          ) : null}
        </div>

        <div className="mt-3 flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            {active ? (
              <span className="shrink-0 rounded-xl bg-surface-muted px-2.5 py-2 font-display text-sm tracking-tight text-foreground">
                Wk {program.current_week} · Day {program.current_day}
              </span>
            ) : null}
            <div className="flex min-w-0 items-center gap-2 rounded-xl bg-surface-muted px-3 py-2 text-sm text-muted">
              <CalendarDays aria-hidden="true" size={16} className="shrink-0 text-faint" />
              <span className="truncate font-medium">{active ? scheduleText(program) : "Not training"}</span>
            </div>
          </div>
          <ProgramActiveToggle key={program.is_active} programId={program.id} isActive={active} variant={paused ? "resume" : "badge"} />
        </div>

        {hold && (
          <p className="mt-2 rounded-xl border border-warn-line bg-warn-soft px-3 py-2 text-xs leading-5 text-warn-ink">
            Paused {hold.startDate} to {hold.endDate}
          </p>
        )}
        {(active || hold) && (
          <ProgramHoldDialog
            programId={program.id}
            programName={program.name}
            activeHold={hold}
            triggerClassName="touch-target text-sm font-semibold text-brand-strong"
          />
        )}

        {program.last_session ? (
          <p className="mt-2 text-xs font-medium text-faint">Last logged {program.last_session}</p>
        ) : null}
      </div>

      <div className="grid grid-cols-3 border-t border-line text-sm font-semibold text-muted">
        <Link
          href={draftId ? `/programs/editor/${draftId}` : `/programs/${program.id}`}
          className="touch-target inline-flex items-center justify-center gap-1.5 border-r border-line transition-colors active:bg-surface-muted"
        >
          <Dumbbell aria-hidden="true" size={15} className="text-brand-strong" />
          Edit
        </Link>
        <Link
          href={draftId ? `/programs/editor/new?from=${draftId}` : `/programs/new?from=${program.id}`}
          className="touch-target inline-flex items-center justify-center gap-1.5 border-r border-line transition-colors active:bg-surface-muted"
        >
          <Copy aria-hidden="true" size={15} className="text-faint" />
          Duplicate
        </Link>
        <DeleteButton
          endpoint={`/api/programs/${program.id}`}
          label="program"
          align="center"
          triggerClassName="touch-target inline-flex items-center justify-center gap-1.5 text-danger-ink transition-colors active:bg-danger-soft"
        >
          <Trash2 aria-hidden="true" size={15} />
          Delete
        </DeleteButton>
      </div>
    </article>
  );
}

export default async function ProgramsPage() {
  let user;

  try {
    user = await requireUser();
  } catch {
    redirect("/login");
  }

  const library = getProgramLibrary(user.id);
  const drafts = listEditorDrafts(user.id);
  const latestMaxes = getLatestTrainingMaxes(user.id);

  const sbs = getSbsSetup(user.id);
  const pausedId = sbs.paused ? sbs.activeProgramId : undefined;
  const current = library.definitions.filter(program => program.is_active === 1 || program.id === pausedId);
  const inactive = library.definitions.filter(program => program.is_active !== 1 && program.id !== pausedId);
  const draftIds = new Map(drafts.map(draft => [draft.activatedProgramId, draft.id]));
  const programCard = (program: ProgramLibraryItem) => renderProgramCard(program, draftIds.get(program.id), program.id === pausedId);

  return (
    <div className="safe-x flex flex-1 flex-col gap-5 py-5">
      <header className="flex items-center justify-between gap-3">
        <h1 className="display text-4xl">Programs</h1>
        <TrainingMaxesModal maxes={latestMaxes} />
      </header>

      {current.length > 0 && (
        <section className="flex flex-col gap-3">
          <h2 className="eyebrow text-xs text-muted">Your programs</h2>
          {current.map(programCard)}
        </section>
      )}

      <section aria-labelledby="ready-programs">
        <div className="flex flex-wrap items-center justify-between gap-x-2">
          <h2 id="ready-programs" className="eyebrow text-xs text-muted">Ready programs</h2>
          <Link href="/programs/new" className="touch-target inline-flex items-center text-sm font-semibold text-brand-strong">
            Choose a program
          </Link>
        </div>
        <div className="card divide-y divide-line">
          <Link href="/programs/sbs" className="touch-target flex items-center justify-between gap-3 px-4 py-3">
            <div>
              <h3 className="display text-2xl">SBS Short</h3>
              <p className="mt-0.5 text-sm text-muted">3 days a week · 7 weeks · Automatic loads</p>
              {sbs.previousProgramId && !sbs.activeProgramId && (
                <p className="mt-1 text-sm font-semibold text-brand-strong">Continue with block {sbs.block}</p>
              )}
            </div>
            <ChevronRight size={20} aria-hidden="true" className="shrink-0 text-muted" />
          </Link>
          <Link href="/programs/new?ready=full-body-supersets-3-day" className="touch-target flex items-center justify-between gap-3 px-4 py-3">
            <div>
              <h3 className="display text-2xl">Full Body Supersets</h3>
              <p className="mt-0.5 text-sm text-muted">3 days a week · 4 weeks · Paired lifts</p>
            </div>
            <ChevronRight size={20} aria-hidden="true" className="shrink-0 text-muted" />
          </Link>
        </div>
        <div className="mt-1 flex flex-wrap gap-x-5 text-sm font-semibold text-muted">
          <Link prefetch={false} href="/programs/editor/new" className="touch-target inline-flex items-center">Build a program</Link>
          <Link href="/programs/import" className="touch-target inline-flex items-center">Import JSON</Link>
        </div>
      </section>

      <ProgramDraftList userId={user.id} drafts={drafts} />
      {inactive.length > 0 && (
        <section className="flex flex-col gap-3">
          <h2 className="eyebrow text-xs text-muted">{current.length ? "Other programs" : "Your programs"}</h2>
          {inactive.map(programCard)}
        </section>
      )}
    </div>
  );
}
