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

// ============================================================ financeiro
// Entradas para cima (azul-marinho), saídas para baixo (lilás): os mesmos tons do Painel (escolha do Daniel, 24/11).
// A posição já diz o sentido e o par passa no teste de daltonismo. Valores em reais (número), não centavos.

const brl0 = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
const brlK = (v: number) => {
  const a = Math.abs(v);
  const s = a >= 1_000_000 ? `${fmtNum(a / 1_000_000)} mi` : a >= 10_000 ? `${Math.round(a / 1000)} mil` : a >= 1000 ? `${fmtNum(a / 1000)} mil` : `${Math.round(a)}`;
  return `${v < 0 ? "−" : ""}R$ ${s}`;
};
export { brl0, brlK };

/** Escala "bonita" que inclui o zero e os dois lados. */
function niceRange(min: number, max: number) {
  const hi = max > 0 ? niceMax(max) : 0;
  const lo = min < 0 ? -niceMax(-min) : 0;
  if (hi === 0 && lo === 0) return { lo: 0, hi: 1 };
  return { lo, hi };
}

/**
 * Caixa projetado: em cima o saldo previsto ao fim de cada semana (linha, com o zero marcado);
 * embaixo, as entradas e saídas previstas de cada semana. Mesmo eixo de tempo, dois painéis (nada de dois eixos).
 */
export function CashFlowChart({ start, weeks, width = 720 }: {
  start: number;   // saldo de hoje
  weeks: { label: string; range: string; inflow: number; outflow: number; balance: number }[];
  width?: number;  // largura do desenho: menor = letras maiores na tela
}) {
  const W = width, L = 78, R = 16, T = 26, lineH = 150, gap = 34, barH = 100, H = T + lineH + gap + barH + 26;
  const n = weeks.length;
  const pts = [start, ...weeks.map((w) => w.balance)];
  const { lo, hi } = niceRange(Math.min(0, ...pts), Math.max(0, ...pts));
  const xs = (i: number) => L + ((W - L - R) * i) / n;                 // i = 0 (hoje) … n (fim da última semana)
  const xc = (i: number) => L + ((W - L - R) * (i + 0.5)) / n;         // centro da semana i
  const y = (v: number) => T + lineH - ((v - lo) / (hi - lo)) * lineH;
  const line = pts.map((v, i) => `${i ? "L" : "M"}${xs(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
  const barTop = T + lineH + gap, mid = barTop + barH / 2;
  const maxB = Math.max(1, ...weeks.map((w) => Math.max(w.inflow, w.outflow)));
  const bh = (v: number) => (v > 0 ? Math.max(2, (barH / 2 - 4) * (v / maxB)) : 0);
  const bw = Math.min(26, ((W - L - R) / n) * 0.32);
  const ticks = [lo, (lo + hi) / 2, hi].filter((v, i, a) => a.indexOf(v) === i);
  const minI = pts.indexOf(Math.min(...pts));
  return (
    <svg className={`chart fin${W > 700 ? " wide" : ""}`} viewBox={`0 0 ${W} ${H}`} role="img"
      aria-label={`Caixa projetado: hoje ${brl0(start)}; ao fim de ${n} semanas ${brl0(pts.at(-1)!)}; menor saldo ${brl0(pts[minI])}`}>
      {ticks.map((t) => <g key={t}><line x1={L} x2={W - R} y1={y(t)} y2={y(t)} className="grid" /><text x={L - 8} y={y(t) + 4} className="tick" textAnchor="end">{brlK(t)}</text></g>)}
      {lo < 0 && <rect x={L} y={y(0)} width={W - L - R} height={y(lo) - y(0)} className="neg-zone" />}
      {lo < 0 && <line x1={L} x2={W - R} y1={y(0)} y2={y(0)} className="zero-line" />}
      <path d={line} className="line" />
      {pts.map((v, i) => (
        <g key={i}>
          <circle cx={xs(i)} cy={y(v)} r={i === minI || i === 0 ? 5 : 3.5} className={v < 0 ? "dot neg" : "dot"} />
          <title>{i === 0 ? `Hoje: ${brl0(v)}` : `Fim da semana ${weeks[i - 1].range}: ${brl0(v)}`}</title>
          <rect x={xs(i) - 14} y={T} width={28} height={lineH} className="hit"><title>{i === 0 ? `Hoje: ${brl0(v)}` : `Fim da semana ${weeks[i - 1].range}: saldo ${brl0(v)}`}</title></rect>
        </g>
      ))}
      {(() => {
        // rótulo acima do ponto; se não couber (perto do topo), vai abaixo
        const lab = (v: number) => (y(v) - 10 < T - 4 ? y(v) + 20 : y(v) - 10);
        return <>
          <text x={xs(0) + 8} y={lab(start)} className="val">hoje {brlK(start)}</text>
          {minI > 0 && minI !== n && <text x={xs(minI)} y={y(pts[minI]) + 22} textAnchor="middle" className={`val ${pts[minI] < 0 ? "neg" : ""}`}>{brlK(pts[minI])}</text>}
          <text x={xs(n) - 2} y={lab(pts[n])} textAnchor="end" className={`val ${pts[n] < 0 ? "neg" : ""}`}>{brlK(pts[n])}</text>
        </>;
      })()}
      <text x={L} y={barTop - 10} className="tick">entra ↑ · sai ↓ por semana</text>
      <line x1={L} x2={W - R} y1={mid} y2={mid} className="grid" />
      {weeks.map((w, i) => (
        <g key={w.range}>
          {w.inflow > 0 && <rect x={xc(i) - bw - 1} y={mid - bh(w.inflow)} width={bw} height={bh(w.inflow)} rx={3} className="bar-in" />}
          {w.outflow > 0 && <rect x={xc(i) + 1} y={mid} width={bw} height={bh(w.outflow)} rx={3} className="bar-out" />}
          <rect x={xc(i) - (W - L - R) / n / 2} y={barTop} width={(W - L - R) / n} height={barH} className="hit">
            <title>{`Semana ${w.range}\nEntra: ${brl0(w.inflow)}\nSai: ${brl0(w.outflow)}\nSaldo no fim: ${brl0(w.balance)}`}</title></rect>
          <text x={xc(i)} y={H - 6} textAnchor="middle" className="tick">{w.label}</text>
        </g>
      ))}
    </svg>
  );
}

/** Saldo das contas dia a dia (linha com área; o trecho abaixo de zero fica marcado). */
export function BalanceChart({ points, width = 720 }: { points: { d: string; v: number }[]; width?: number }) {
  const W = width, H = 250, L = 78, R = 16, T = 26, B = 26;
  const vs = points.map((p) => p.v);
  const { lo, hi } = niceRange(Math.min(0, ...vs), Math.max(0, ...vs));
  const n = Math.max(1, points.length - 1);
  const x = (i: number) => L + ((W - L - R) * i) / n;
  const y = (v: number) => T + (H - T - B) - ((v - lo) / (hi - lo)) * (H - T - B);
  const d = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.v).toFixed(1)}`).join("");
  const area = `${d}L${x(points.length - 1).toFixed(1)},${y(Math.max(lo, 0))}L${x(0).toFixed(1)},${y(Math.max(lo, 0))}Z`;
  const step = Math.max(1, Math.ceil(points.length / Math.max(3, Math.floor(W / 110))));
  const last = points.at(-1)!;
  const minI = vs.indexOf(Math.min(...vs)), maxI = vs.indexOf(Math.max(...vs));
  const ticks = [lo, (lo + hi) / 2, hi].filter((v, i, a) => a.indexOf(v) === i);
  return (
    <svg className="chart fin" viewBox={`0 0 ${W} ${H}`} role="img"
      aria-label={`Saldo das contas: hoje ${brl0(last.v)}; maior ${brl0(vs[maxI])}; menor ${brl0(vs[minI])}`}>
      {ticks.map((t) => <g key={t}><line x1={L} x2={W - R} y1={y(t)} y2={y(t)} className="grid" /><text x={L - 8} y={y(t) + 4} className="tick" textAnchor="end">{brlK(t)}</text></g>)}
      {lo < 0 && <rect x={L} y={y(0)} width={W - L - R} height={y(lo) - y(0)} className="neg-zone" />}
      {lo < 0 && <line x1={L} x2={W - R} y1={y(0)} y2={y(0)} className="zero-line" />}
      <path d={area} className="area" />
      <path d={d} className="line thin" />
      {points.map((p, i) => <rect key={p.d} x={x(i) - (W - L - R) / n / 2} y={T} width={(W - L - R) / n} height={H - T - B} className="hit">
        <title>{`${ddmm(p.d)}: ${brl0(p.v)}`}</title></rect>)}
      {/* maior e menor saldo; some quando cairia em cima do rótulo de hoje */}
      {[minI, maxI].filter((i, k, a) => a.indexOf(i) === k && i !== points.length - 1
        && !(x(points.length - 1) - x(i) < 140 && Math.abs(y(vs[i]) - y(last.v)) < 28)).map((i) => (
        <g key={i}><circle cx={x(i)} cy={y(vs[i])} r={4} className={vs[i] < 0 ? "dot neg" : "dot"} />
          <text x={x(i)} y={i === minI && y(vs[i]) + 18 < H - B - 4 ? y(vs[i]) + 18 : y(vs[i]) - 9} textAnchor="middle" className="tick strong">{brlK(vs[i])}</text></g>
      ))}
      <circle cx={x(points.length - 1)} cy={y(last.v)} r={5} className={last.v < 0 ? "dot neg" : "dot"} />
      <text x={x(points.length - 1) - 8} y={y(last.v) - 10} textAnchor="end" className="val">{brlK(last.v)} hoje</text>
      {points.map((p, i) => (i % step === 0 ? <text key={p.d} x={x(i)} y={H - 6} textAnchor="middle" className="tick">{ddmm(p.d)}</text> : null))}
    </svg>
  );
}

/** Entradas (↑) e saídas (↓) por mês, com o resultado escrito; o previsto que falta no mês atual vem tracejado. */
export function InOutChart({ months, width = 720, note = "↑ entrou · ↓ saiu · embaixo, o resultado" }: {
  months: { label: string; inflow: number; outflow: number; pendingIn?: number; pendingOut?: number }[];
  width?: number; note?: string;
}) {
  const W = width, H = 300, L = 70, R = 12, T = 30, B = 46;
  const up = Math.max(0, ...months.map((m) => m.inflow + (m.pendingIn ?? 0)));
  const dn = Math.max(0, ...months.map((m) => m.outflow + (m.pendingOut ?? 0)));
  // só desenha o lado que tem valor (sem eixo negativo vazio quando nada saiu, e vice-versa)
  const hi = up > 0 || dn === 0 ? niceMax(Math.max(1, up)) : 0, lo = dn > 0 ? -niceMax(dn) : 0;
  const plotH = H - T - B;
  const y = (v: number) => T + plotH - ((v - lo) / (hi - lo)) * plotH;
  const n = months.length, slot = (W - L - R) / n, bw = Math.min(46, slot * 0.5);
  const xc = (i: number) => L + slot * (i + 0.5);
  return (
    <svg className="chart fin" viewBox={`0 0 ${W} ${H}`} role="img"
      aria-label={months.map((m) => `${m.label}: entrou ${brl0(m.inflow)}, saiu ${brl0(m.outflow)}`).join("; ")}>
      <defs><pattern id="hatch-in" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" className="hatch-bg-in" /><line x1="0" y1="0" x2="0" y2="6" className="hatch-in" /></pattern>
        <pattern id="hatch-out" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(135)"><rect width="6" height="6" className="hatch-bg-out" /><line x1="0" y1="0" x2="0" y2="6" className="hatch-out" /></pattern></defs>
      {[lo, lo / 2, 0, hi / 2, hi].filter((t, i, a) => a.indexOf(t) === i).map((t) => <g key={t}><line x1={L} x2={W - R} y1={y(t)} y2={y(t)} className={t === 0 ? "zero-line soft" : "grid"} />
        <text x={L - 8} y={y(t) + 4} className="tick" textAnchor="end">{brlK(Math.abs(t))}</text></g>)}
      {months.map((m, i) => {
        const res = m.inflow - m.outflow;
        const pIn = m.pendingIn ?? 0, pOut = m.pendingOut ?? 0;
        return (
          <g key={m.label}>
            {m.inflow > 0 && <rect x={xc(i) - bw / 2} y={y(m.inflow)} width={bw} height={y(0) - y(m.inflow) - 1} rx={3} className="bar-in" />}
            {pIn > 0 && <rect x={xc(i) - bw / 2} y={y(m.inflow + pIn)} width={bw} height={y(m.inflow) - y(m.inflow + pIn) - 1} rx={3} fill="url(#hatch-in)" className="bar-pending-in" />}
            {m.outflow > 0 && <rect x={xc(i) - bw / 2} y={y(0) + 1} width={bw} height={y(-m.outflow) - y(0) - 1} rx={3} className="bar-out" />}
            {pOut > 0 && <rect x={xc(i) - bw / 2} y={y(-m.outflow) + 1} width={bw} height={y(-(m.outflow + pOut)) - y(-m.outflow) - 1} rx={3} fill="url(#hatch-out)" className="bar-pending-out" />}
            <rect x={xc(i) - slot / 2} y={T} width={slot} height={plotH} className="hit"><title>{`${m.label}\nEntrou: ${brl0(m.inflow)}${pIn ? ` (+ ${brl0(pIn)} previsto)` : ""}\nSaiu: ${brl0(m.outflow)}${pOut ? ` (+ ${brl0(pOut)} previsto)` : ""}\nResultado: ${brl0(res)}`}</title></rect>
            <text x={xc(i)} y={H - 24} textAnchor="middle" className="tick strong">{m.label}</text>
            <text x={xc(i)} y={H - 7} textAnchor="middle" className={`tick res ${res < 0 ? "neg" : "pos"}`}>{res >= 0 ? "+" : ""}{brlK(res)}</text>
          </g>
        );
      })}
      <text x={L} y={14} className="tick">{note}</text>
    </svg>
  );
}

/** Em aberto por vencimento: uma barra por lado (a receber / a pagar), em faixas de prazo. */
export function AgingBars({ rows }: {
  rows: { label: string; tone: "in" | "out"; parts: { label: string; value: number; late?: boolean }[] }[];
}) {
  const max = Math.max(1, ...rows.map((r) => r.parts.reduce((a, p) => a + p.value, 0)));
  return (
    <div className="aging">
      {rows.map((r) => {
        const total = r.parts.reduce((a, p) => a + p.value, 0);
        return (
          <div key={r.label} className="aging-row">
            <div className="aging-top"><span>{r.label}</span><b>{brl0(total)}</b></div>
            <div className="aging-track" style={{ width: `${Math.max(2, (total / max) * 100)}%` }}>
              {r.parts.filter((p) => p.value > 0).map((p, i) => (
                <span key={p.label} className={`seg ${r.tone} s${i} ${p.late ? "late" : ""}`} style={{ flexGrow: p.value }} title={`${p.label}: ${brl0(p.value)}`} />
              ))}
            </div>
            <ul className="aging-legend">{r.parts.map((p, i) => (
              <li key={p.label} className={p.value ? "" : "zero"}><i className={`seg ${r.tone} s${i} ${p.late ? "late" : ""}`} />{p.label}<b>{brl0(p.value)}</b></li>
            ))}</ul>
          </div>
        );
      })}
    </div>
  );
}

/**
 * Barras agrupadas por período (ex.: semanas), um eixo só, com legenda e dica ao passar o mouse (<title>).
 * `series` traz a cor de cada grupo; `rows` os valores na mesma ordem.
 */
export function GroupedBars({ rows, series, format = fmtNum, width = 720, height = 220, label }: {
  rows: { label: string; values: number[] }[]; series: { name: string; color: string }[]; format?: (n: number) => string;
  width?: number; height?: number; label: string;
}) {
  const padL = 40, padB = 24, padT = 10, w = width - padL - 8, h = height - padB - padT;
  const max = Math.max(1, ...rows.flatMap((r) => r.values));
  const step = niceStep(max / 4), top = Math.ceil(max / step) * step;
  const gw = w / Math.max(1, rows.length), bw = Math.max(3, Math.min(22, (gw - 8) / series.length - 2));
  const y = (v: number) => padT + h - (v / top) * h;
  return (
    <figure className="chart" style={{ margin: 0 }}>
      <svg viewBox={`0 0 ${width} ${height}`} width="100%" role="img" aria-label={label}>
        {Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step).map((v) => (
          <g key={v}><line x1={padL} x2={width - 8} y1={y(v)} y2={y(v)} stroke="var(--line)" strokeWidth={1} />
            <text x={padL - 6} y={y(v) + 4} textAnchor="end" fontSize={11} fill="var(--text-2)">{format(v)}</text></g>))}
        {rows.map((r, i) => {
          const x0 = padL + i * gw + (gw - series.length * (bw + 2)) / 2;
          return (
            <g key={r.label}>
              {r.values.map((v, k) => v > 0 && (
                <rect key={k} x={x0 + k * (bw + 2)} y={y(v)} width={bw} height={Math.max(1, padT + h - y(v))} rx={Math.min(4, bw / 2)} fill={series[k].color}>
                  <title>{`${r.label} · ${series[k].name}: ${format(v)}`}</title></rect>))}
              <text x={padL + i * gw + gw / 2} y={height - 6} textAnchor="middle" fontSize={11} fill="var(--text-2)">{r.label}</text>
            </g>);
        })}
      </svg>
      <figcaption className="legend">{series.map((s) => <span key={s.name}><i style={{ background: s.color }} />{s.name}</span>)}</figcaption>
    </figure>
  );
}

function niceStep(raw: number) {
  const p = 10 ** Math.floor(Math.log10(Math.max(raw, 1e-9)));
  const m = raw / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p;
}

/**
 * Balanço mensal (estilo Mobills): em cada mês, "entrou" e "saiu" lado a lado partindo do zero, o previsto
 * hachurado em cima e o resultado escrito embaixo. Entrada pequena continua visível ao lado de saída grande.
 */
export function MonthBalance({ months, width = 520 }: {
  months: { label: string; inflow: number; outflow: number; pendingIn?: number; pendingOut?: number }[]; width?: number;
}) {
  const W = width, H = 260, L = 56, R = 8, T = 14, B = 46;
  const top = niceMax(Math.max(1, ...months.map((m) => Math.max(m.inflow + (m.pendingIn ?? 0), m.outflow + (m.pendingOut ?? 0)))));
  const plotH = H - T - B;
  const y = (v: number) => T + plotH - (v / top) * plotH;
  const n = Math.max(1, months.length), slot = (W - L - R) / n, bw = Math.min(30, slot * 0.3), gap = 4;
  const xc = (i: number) => L + slot * (i + 0.5);
  const bar = (x: number, v: number, base: number, cls: string, fill?: string) =>
    v > 0 ? <rect x={x} y={y(base + v)} width={bw} height={Math.max(1, y(base) - y(base + v))} rx={4} className={cls} fill={fill} /> : null;
  return (
    <svg className="chart mbal" viewBox={`0 0 ${W} ${H}`} role="img"
      aria-label={months.map((m) => `${m.label}: entrou ${brl0(m.inflow)}, saiu ${brl0(m.outflow)}, resultado ${brl0(m.inflow - m.outflow)}`).join("; ")}>
      <defs>
        <pattern id="mb-hin" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" className="mb-hbg-in" /><line x1="0" y1="0" x2="0" y2="6" className="mb-hl-in" /></pattern>
        <pattern id="mb-hout" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" className="mb-hbg-out" /><line x1="0" y1="0" x2="0" y2="6" className="mb-hl-out" /></pattern>
      </defs>
      {[0, top / 2, top].map((t) => <g key={t}><line x1={L} x2={W - R} y1={y(t)} y2={y(t)} className={t === 0 ? "zero-line soft" : "grid"} />
        <text x={L - 8} y={y(t) + 4} className="tick" textAnchor="end">{brlK(t)}</text></g>)}
      {months.map((m, i) => {
        const res = m.inflow - m.outflow, xi = xc(i) - bw - gap / 2, xo = xc(i) + gap / 2;
        return (
          <g key={m.label}>
            {bar(xi, m.inflow, 0, "mb-in")}{bar(xi, m.pendingIn ?? 0, m.inflow, "mb-pin", "url(#mb-hin)")}
            {bar(xo, m.outflow, 0, "mb-out")}{bar(xo, m.pendingOut ?? 0, m.outflow, "mb-pout", "url(#mb-hout)")}
            <rect x={xc(i) - slot / 2} y={T} width={slot} height={plotH} className="hit"><title>{`${m.label}\nEntrou: ${brl0(m.inflow)}${m.pendingIn ? ` (+ ${brl0(m.pendingIn)} previsto)` : ""}\nSaiu: ${brl0(m.outflow)}${m.pendingOut ? ` (+ ${brl0(m.pendingOut)} previsto)` : ""}\nResultado: ${brl0(res)}`}</title></rect>
            <text x={xc(i)} y={H - 26} textAnchor="middle" className="tick strong">{m.label}</text>
            <text x={xc(i)} y={H - 8} textAnchor="middle" className={`tick res ${res < 0 ? "neg" : "pos"}`}>{res >= 0 ? "+" : "−"}{brlK(Math.abs(res))}</text>
          </g>
        );
      })}
    </svg>
  );
}

/**
 * Caixa semana a semana em tabela (o "saldo do final do dia" do Mobills, por semana): quanto entra, quanto sai,
 * uma barrinha de comparação e o saldo no fim de cada semana, vermelho quando fica negativo.
 */
export function WeekCash({ start, weeks }: {
  start: number; weeks: { label: string; range: string; inflow: number; outflow: number; balance: number }[];
}) {
  const max = Math.max(1, ...weeks.map((w) => Math.max(w.inflow, w.outflow)));
  const pct = (v: number) => `${Math.max(v > 0 ? 3 : 0, (v / max) * 100)}%`;
  // como o Mobills: só as semanas com movimento; no fim, o saldo da última semana
  const shown = weeks.filter((w) => w.inflow || w.outflow);
  const last = weeks.at(-1);
  const tail = last && shown.at(-1) !== last ? last : null;
  return (
    <div className="table-wrap"><table className="weekcash">
      <thead><tr><th>Semana</th><th className="num">Entra</th><th className="num">Sai</th><th aria-hidden className="wc-bars-h"></th><th className="num">Saldo no fim</th></tr></thead>
      <tbody>
        <tr className="wc-now"><td>Hoje</td><td /><td /><td /><td className={`num money ${start < 0 ? "neg" : ""}`}>{brl0(start)}</td></tr>
        {shown.length === 0 && <tr><td colSpan={5} className="muted">Nada lançado para entrar ou sair nessas semanas.</td></tr>}
        {shown.map((w) => (
          <tr key={w.label} title={w.range}>
            <td>{w.range}</td>
            <td className="num money pos">{w.inflow ? brl0(w.inflow) : "—"}</td>
            <td className="num money negc">{w.outflow ? brl0(w.outflow) : "—"}</td>
            <td className="wc-bars" aria-hidden><span className="wc-in" style={{ width: pct(w.inflow) }} /><span className="wc-out" style={{ width: pct(w.outflow) }} /></td>
            <td className={`num money ${w.balance < 0 ? "neg" : ""}`}><b>{brl0(w.balance)}</b></td>
          </tr>
        ))}
        {tail && <tr className="wc-end"><td>até {tail.range.split(" a ")[1]}</td><td /><td /><td /><td className={`num money ${tail.balance < 0 ? "neg" : ""}`}><b>{brl0(tail.balance)}</b></td></tr>}
      </tbody>
    </table></div>
  );
}
