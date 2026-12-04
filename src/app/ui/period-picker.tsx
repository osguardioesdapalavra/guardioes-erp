import Link from "next/link";
import { PERIODS, ddmm, type PeriodKey } from "@/server/lib/dates";

/** Caixinha de período: mostra o escolhido (com as datas) e abre a lista. Sem JavaScript: são links. */
export function PeriodPicker({ current, start, end, base, param = "periodo" }: { current: PeriodKey; start: string; end: string; base: string; param?: string }) {
  const label = PERIODS.find((p) => p.key === current)!.label;
  const dates = start === end ? ddmm(start) : `${ddmm(start)} a ${ddmm(end)}`;
  return (
    <details className="period-pick" key={current}>
      <summary aria-label={`Período: ${label}, ${dates}. Trocar período`}>
        <span className="small muted">Período</span> <b>{label}</b> <span className="small muted">· {dates}</span> <span aria-hidden>▾</span>
      </summary>
      <div className="menu-pop" role="menu">
        {PERIODS.map((p) => (
          <Link key={p.key} role="menuitem" href={`${base}?${param}=${p.key}`} className={p.key === current ? "on" : undefined}
            aria-current={p.key === current ? "true" : undefined}>{p.label}</Link>))}
      </div>
    </details>
  );
}
