/**
 * Gráficos simples em SVG, desenhados no servidor (sem biblioteca, sem JavaScript no navegador).
 * Cores pelos tokens do CSS: funcionam no tema claro e passam no contraste.
 */
import { addDays, daysBetween, ddmm } from "@/server/lib/dates";

/** Barra de progresso com o marcador do "alvo de hoje". */
export function GoalBar({ done, target, expected, label }: { done: number; target: number; expected?: number; label?: string }) {
  const pct = (v: number) => `${Math.max(0, Math.min(100, target ? (v / target) * 100 : 0))}%`;
  return (
    <div className="goalbar" role="img" aria-label={`${done} de ${target}${expected !== undefined ? `; alvo de hoje ${expected}` : ""}`}>
      {expected !== undefined && (() => {
        const at = target ? (expected / target) * 100 : 0;   // rótulo não sai da caixa nas pontas
        const side = at < 12 ? "start" : at > 88 ? "end" : "mid";
        return <div className={`goalbar-mark ${side}`} style={{ left: pct(expected) }}><span>{label ?? `alvo hoje ${fmtNum(expected)}`}</span></div>;
      })()}
      <div className="goalbar-track"><div className="goalbar-fill" style={{ width: pct(done) }} /></div>
    </div>
  );
}

export const fmtNum = (n: number) => n.toLocaleString("pt-BR", { maximumFractionDigits: 1 });

/**
 * Curva acumulada (realizado) × linha da meta, com as barras do dia embaixo.
 * `daily` só traz dias com movimento; os outros contam zero.
 */
export function CurveChart({ start, end, today, target, daily, unit = "pedidos" }: {
  start: string; end: string; today: string; target: number | null; daily: { d: string; n: number }[]; unit?: string;
}) {
  const days = Math.max(1, daysBetween(start, end) + 1);
  const upto = Math.min(days, Math.max(0, daysBetween(start, today) + 1));
  const byDay = new Map(daily.map((x) => [x.d, x.n]));
  const series: { d: string; n: number; acc: number }[] = [];
  let acc = 0;
  for (let i = 0; i < upto; i++) { const d = addDays(start, i); const n = byDay.get(d) ?? 0; acc += n; series.push({ d, n, acc }); }
  const W = 720, H = 300, L = 36, R = 14, T = 18, curveH = 170, barTop = T + curveH + 26, barH = 52;
  const maxY = niceMax(Math.max(target ?? 0, acc, 1));
  const x = (i: number) => L + ((W - L - R) * (days === 1 ? 0.5 : i / (days - 1)));
  const y = (v: number) => T + curveH - (curveH * v) / maxY;
  const maxBar = Math.max(1, ...series.map((s) => s.n));
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(maxY * f));
  const step = Math.max(1, Math.ceil(days / 9));
  const realized = series.map((s, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(s.acc).toFixed(1)}`).join("");
  const area = series.length ? `${realized}L${x(series.length - 1).toFixed(1)},${y(0)}L${x(0).toFixed(1)},${y(0)}Z` : "";
  const todayIdx = upto - 1;
  const bw = Math.max(3, Math.min(18, ((W - L - R) / days) * 0.6));
  return (
    <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img"
      aria-label={`Curva de ${unit}: ${acc} até ${ddmm(series.at(-1)?.d ?? start)}${target ? ` de uma meta de ${target}` : ""}`}>
      {ticks.map((t) => <g key={t}><line x1={L} x2={W - R} y1={y(t)} y2={y(t)} className="grid" /><text x={L - 6} y={y(t) + 4} className="tick" textAnchor="end">{t}</text></g>)}
      {target ? <>
        <line x1={x(0)} y1={y(0)} x2={x(days - 1)} y2={y(target)} className="target" />
        <text x={W - R} y={y(target) - 6} textAnchor="end" className="tick strong">meta {target}</text>
      </> : null}
      {area && <path d={area} className="area" />}
      {realized && <path d={realized} className="line" />}
      {todayIdx >= 0 && todayIdx < days && <>
        <line x1={x(todayIdx)} x2={x(todayIdx)} y1={T} y2={barTop + barH} className="today" />
        <circle cx={x(todayIdx)} cy={y(acc)} r={5} className="dot" />
        <text x={x(todayIdx)} y={y(acc) - 10} textAnchor="middle" className="val">{acc}</text>
      </>}
      {series.map((s, i) => {
        const h = s.n ? Math.max(4, (barH * s.n) / maxBar) : 0;
        return <g key={s.d}>
          {s.n > 0 ? <><rect x={x(i) - bw / 2} y={barTop + barH - h} width={bw} height={h} rx={3} className="bar" />
            <text x={x(i)} y={barTop + barH - h - 4} textAnchor="middle" className="tick">{s.n}</text></>
            : <line x1={x(i) - bw / 2} x2={x(i) + bw / 2} y1={barTop + barH} y2={barTop + barH} className="zero" />}
        </g>;
      })}
      {Array.from({ length: days }, (_, i) => i).filter((i) => i % step === 0 || i === todayIdx).map((i) => (
        <text key={i} x={x(i)} y={H - 4} textAnchor="middle" className={`tick${i === todayIdx ? " strong" : ""}`}>{ddmm(addDays(start, i))}</text>
      ))}
      <text x={W - R} y={barTop - 6} textAnchor="end" className="tick">{unit} por dia</text>
    </svg>
  );
}

function niceMax(v: number) {
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

/** Barras horizontais (ranking): nome, valor e barra proporcional. */
export function HBars({ rows, format = fmtNum }: { rows: { label: string; value: number; sub?: string; tone?: "danger" | "ok" }[]; format?: (n: number) => string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="hbars">
      {rows.map((r) => (
        <li key={r.label}>
          <div className="hbars-top"><span>{r.label}{r.sub && <small> {r.sub}</small>}</span><b>{format(r.value)}</b></div>
          <div className="hbars-track"><div className={`hbars-fill ${r.tone ?? ""}`} style={{ width: `${(r.value / max) * 100}%` }} /></div>
        </li>
      ))}
    </ul>
  );
}

/** Barra empilhada com legenda (participação). */
export function SplitBar({ parts }: { parts: { label: string; value: number; color: string; display?: string }[] }) {
  const total = parts.reduce((a, p) => a + p.value, 0);
  if (!total) return null;
  return (
    <div>
      <div className="splitbar" role="img" aria-label={parts.map((p) => `${p.label} ${Math.round((p.value / total) * 100)}%`).join(", ")}>
        {parts.filter((p) => p.value > 0).map((p) => <span key={p.label} style={{ flexGrow: p.value, background: p.color }} />)}
      </div>
      <ul className="legend">
        {parts.map((p) => (
          <li key={p.label}><i style={{ background: p.color }} />{p.label}
            <b>{p.display ?? p.value}</b><small>{Math.round((p.value / total) * 100)}%</small></li>
        ))}
      </ul>
    </div>
  );
}

