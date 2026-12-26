"use client";

import { useId, useState } from "react";

const minus1 = (d: string) => { const t = new Date(`${d}T12:00:00Z`); t.setUTCDate(t.getUTCDate() - 1); return t.toISOString().slice(0, 10); };

/** Data em um toque: Hoje · Ontem · Outro dia (abre o calendário). Grava no campo `name`. */
export function DateChips({ name, label, today, defaultValue, max, tone = "navy", onChange }: {
  name: string; label: string; today: string; defaultValue?: string; max?: string; tone?: "navy" | "red" | "green"; onChange?: (v: string) => void;
}) {
  const yesterday = minus1(today);
  const start = defaultValue ?? today;
  const [value, setValue] = useState(start);
  const [other, setOther] = useState(start !== today && start !== yesterday);
  const id = useId();
  const set = (v: string) => { setValue(v); onChange?.(v); };
  const pick = (v: string, o = false) => { set(v); setOther(o); };
  const on = (k: "hoje" | "ontem" | "outro") => (k === "outro" ? other : !other && value === (k === "hoje" ? today : yesterday));
  return (
    <div className="field">
      <span className="label" id={`${id}-l`}>{label}</span>
      <div className={`date-chips tone-${tone}`} role="group" aria-labelledby={`${id}-l`}>
        <button type="button" className={on("hoje") ? "on" : ""} aria-pressed={on("hoje")} onClick={() => pick(today)}>Hoje</button>
        <button type="button" className={on("ontem") ? "on" : ""} aria-pressed={on("ontem")} onClick={() => pick(yesterday)}>Ontem</button>
        <button type="button" className={on("outro") ? "on" : ""} aria-pressed={on("outro")} onClick={() => setOther(true)}>Outro dia…</button>
        {other && <input type="date" aria-label={label} value={value} max={max} onChange={(e) => set(e.target.value)} required />}
      </div>
      <input type="hidden" name={name} value={value} />
    </div>
  );
}
