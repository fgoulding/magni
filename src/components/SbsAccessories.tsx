"use client";

import { useId, useRef, useState } from "react";
import { Pencil } from "lucide-react";
import { MAX_ACCESSORIES, SBS_DAYS, type SbsAccessory, type SbsKey } from "@/features/sbs/plan";

type Props = {
  dayKey: SbsKey; groups: SbsAccessory[][]; disabled: boolean;
  loads: Record<string, number>; unit: "lb" | "kg";
  onChange: (next: SbsAccessory[][]) => void;
  onEditingChange: (active: boolean) => void;
};
type Edit = { original?: SbsAccessory; items: SbsAccessory[] };
const suggestions = SBS_DAYS.flatMap(day => [day.single, ...day.pair]);
const blank = (): SbsAccessory => ({ key: crypto.randomUUID(), name: "", min: 8, max: 12, bodyweight: false });
const button = "touch-target rounded-xl border border-line px-2 py-2 text-sm font-semibold disabled:opacity-50";
const input = "touch-target w-full min-w-0 rounded-xl border border-line bg-surface px-2 text-base text-foreground";
const normalized = (name: string) => name.trim().toLowerCase();

export function SbsAccessories({ dayKey, groups, onChange, disabled, onEditingChange, loads, unit }: Props) {
  const [edit, setEdit] = useState<Edit | null>(null);
  const [error, setError] = useState("");
  const returnFocus = useRef<HTMLButtonElement | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const listId = useId();
  const main = SBS_DAYS.find(day => day.key === dayKey)!;
  const remaining = MAX_ACCESSORIES - groups.flat().length;

  function open(button: HTMLButtonElement, items: SbsAccessory[], original?: SbsAccessory) {
    returnFocus.current = button;
    setEdit({ items, original });
    setError("");
    onEditingChange(true);
  }
  function close() {
    setEdit(null);
    onEditingChange(false);
    requestAnimationFrame(() => {
      if (returnFocus.current?.isConnected) returnFocus.current.focus();
      else top.current?.focus();
    });
  }
  function replace(items: SbsAccessory[]) {
    if (!edit?.original) onChange([...groups, items]);
    else onChange(groups.map(group => group.flatMap(item => item.key === edit.original?.key ? items : [item])).filter(group => group.length));
    close();
  }
  function save() {
    if (!edit) return;
    const names = new Set([normalized(main.name), ...groups.flat().filter(a => a.key !== edit.original?.key).map(a => normalized(a.name))]);
    for (const item of edit.items) {
      const name = normalized(item.name);
      if (!name) return setError("Enter an exercise name.");
      if (names.has(name)) return setError("Choose a different exercise. This one is already in the workout.");
      if (![item.min, item.max].every(Number.isInteger) || item.min < 1 || item.max < item.min || item.max > 1000) {
        return setError("Use a rep range from 1 to 1,000 with the smaller number first.");
      }
      names.add(name);
    }
    const old = edit.original;
    replace(edit.items.map(item => {
      const changed = old && (normalized(old.name) !== normalized(item.name) || old.bodyweight !== item.bodyweight);
      return { ...item, key: changed ? crypto.randomUUID() : item.key, name: item.name.trim() };
    }));
  }
  function update(index: number, patch: Partial<SbsAccessory>) {
    if (!edit) return;
    const match = suggestions.find(a => a.name === patch.name);
    setEdit({ ...edit, items: edit.items.map((item, i) => i === index
      ? { ...item, ...match, ...patch, key: item.key } : item) });
    setError("");
  }
  const editor = edit && <div className="grid min-w-0 gap-3 rounded-xl bg-surface-muted p-3" onKeyDown={event => {
      if (event.key === "Escape") { event.preventDefault(); close(); }
      if (event.key === "Enter" && event.target instanceof HTMLInputElement) { event.preventDefault(); save(); }
    }}>
      <datalist id={listId}>{suggestions.map(item => <option key={item.key} value={item.name} />)}</datalist>
      {edit.items.map((item, index) => (
        <div key={item.key} className="grid min-w-0 gap-2">
          <label className="grid min-w-0 gap-1 text-sm font-semibold">
            {edit.items.length > 1 ? "Exercise " + (index + 1) : "Exercise name"}
            <input autoFocus={!index} list={listId} autoComplete="off" maxLength={140} className={input} placeholder="Choose or type a lift"
              value={item.name} onChange={e => update(index, { name: e.target.value })} />
          </label>
          <div className="flex flex-wrap items-end gap-2">
            {(["min","max"] as const).map(limit => (
              <label key={limit} className="grid w-17 gap-1 text-sm">
                {limit === "min" ? "Min reps" : "Max reps"}
                <input className={input} type="number" min="1" max="1000" inputMode="numeric" value={item[limit] || ""}
                  onChange={e => update(index, { [limit]: Number(e.target.value) })} />
              </label>
            ))}
            <label className="touch-target flex items-center gap-1.5 text-sm">
              <input type="checkbox" checked={item.bodyweight} onChange={e => update(index, { bodyweight: e.target.checked })} />
              Bodyweight
            </label>
          </div>
        </div>
      ))}
      {error && <p role="alert" className="text-sm text-danger-ink">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={button + " bg-foreground text-background"} onClick={save}>Save changes</button>
        <button type="button" className={button} onClick={close}>Cancel</button>
        {edit.original && <button type="button" className="touch-target text-sm font-semibold text-danger-ink" onClick={() => replace([])}>Remove exercise</button>}
      </div>
    </div>;

  function regroup(index: number, split: boolean) {
    const next = [...groups];
    if (split) next.splice(index, 1, ...groups[index].map(item => [item]));
    else next.splice(index, 2, [...groups[index], ...groups[index+1]]);
    onChange(next);
  }
  return <div ref={top} tabIndex={-1} role="group" aria-label={main.name + " accessories"} className="grid min-w-0 gap-2">
    {groups.map((group, i) => {
      const pair = group.length === 2;
      return <div key={group[0].key} className="min-w-0 border-t border-line">
        {pair && <div className="flex flex-wrap items-center justify-between gap-x-2">
          <span className="eyebrow">Superset</span>
          {!disabled && !edit && <button type="button" className="touch-target text-sm font-semibold text-brand-strong"
            onClick={() => regroup(i, true)}>Split superset</button>}
        </div>}
        {group.map(item => {
          const value = loads[item.key];
          const detail = item.bodyweight ? "Bodyweight" : value > 0 ? value + " " + unit : "";
          if (edit?.original?.key === item.key) return <div key={item.key}>{editor}</div>;
          return <button type="button" key={item.key} disabled={disabled || !!edit} aria-label={"Edit " + item.name}
            className="touch-target flex w-full items-center justify-between gap-2 py-1.5 text-left"
            onClick={e => open(e.currentTarget, [item], item)}>
            <span className="min-w-0 break-words">
              <span className="block font-semibold">{item.name}</span>
              <span className="block text-sm text-muted">3 × {item.min}{item.max !== item.min && "–" + item.max}{detail && " · " + detail}</span>
            </span>
            {!disabled && !edit && <Pencil size={16} aria-hidden="true" className="shrink-0 text-muted" />}
          </button>;
        })}
        {!disabled && !edit && !pair && groups[i + 1]?.length === 1 &&
          <button type="button" className="touch-target text-sm font-semibold text-brand-strong" onClick={() => regroup(i, false)}>Pair with next</button>}
      </div>;
    })}
    {edit && !edit.original && editor}
    {!disabled && !edit && remaining > 0 && <div className="flex flex-wrap gap-2">
      <button type="button" className={button + " flex-1"} onClick={e => open(e.currentTarget, [blank()])}>Add exercise</button>
      {remaining > 1 && <button type="button" className={button + " flex-1"} onClick={e => open(e.currentTarget, [blank(), blank()])}>Add superset</button>}
    </div>}
  </div>;
}
