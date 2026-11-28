import Link from "next/link";
import { GroupedBars, HBars } from "@/app/ui/charts";
import { NoAccess } from "@/app/ui/no-access";
import { ddmm } from "@/server/lib/dates";
import { can } from "@/server/modules/access/context";
import { productionDashboard } from "@/server/modules/production/dashboard";
import { requireTenant } from "@/server/web/session";
import { ProdTabs } from "../tabs";

export const metadata = { title: "Produção · Dashboard" };
const C1 = "#2f3fb8", C2 = "#8b6fe0";   // paleta validada (daltonismo e contraste)
const num = (v: number, d = 1) => v.toLocaleString("pt-BR", { maximumFractionDigits: d });
const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const pct = (v: number | null, d = 0) => (v === null || Number.isNaN(v) ? "—" : `${(v * 100).toLocaleString("pt-BR", { maximumFractionDigits: d })}%`);
const dev = (v: number | null) => (v === null ? "—" : `${v > 0 ? "+" : ""}${pct(v)}`);
const kg = (g: number) => (g >= 1000 ? `${num(g / 1000, 2)} kg` : `${num(g, 0)} g`);

/** Dashboard de produção: o que saiu, o que falhou e por quê, previsto × real, máquinas e custo por peça boa. */
export default async function Page({ searchParams }: { searchParams: Promise<{ dias?: string }> }) {
  const t = await requireTenant();
  if (!can(t, "production.read")) return <NoAccess />;
  const days = (await searchParams).dias === "90" ? 90 : 30;
  const d = await productionDashboard(t, days);
  const k = d.kpi;
  const printerColor = new Map(d.printers.map((p, i) => [p.id, i % 2 ? C2 : C1]));
  const weekRows = d.weeks.map((w) => ({ label: ddmm(w.week), values: [w.good, w.lost] }));
  const hourRows = d.weeks.map((w) => ({ label: ddmm(w.week), values: d.printers.map((p) => w.hoursBy[p.id] ?? 0) }));
  const empty = k.trays === 0;
  return (
    <>
      <div className="page-head">
        <div><h1>Produção 3D</h1><p>Dashboard: peças boas e perdidas, motivos das falhas, previsto × real e o uso de cada máquina.</p></div>
        <nav className="row" style={{ gap: 6 }} aria-label="Período">
          {[30, 90].map((n) => <Link key={n} href={`/app/producao/painel?dias=${n}`} className={`btn btn-sm ${days === n ? "btn-primary" : "btn-ghost"}`}
            aria-current={days === n ? "page" : undefined}>{n} dias</Link>)}
        </nav>
      </div>
      <ProdTabs on="painel" />
      <p className="muted small" style={{ marginTop: 0 }}>De {ddmm(d.start)} a {ddmm(d.today)} · só bandejas finalizadas de produção{d.tests.n ? ` · testes à parte: ${d.tests.n} (${brl(d.tests.cost)})` : ""}.</p>

      <section className="tiles cols-6" aria-label="Resumo">
        <div className="tile"><div className="label">Peças boas</div><div className="value">{num(k.good, 0)}</div><div className="hint">{k.trays} bandeja(s) · {num(k.planned, 0)} previstas</div></div>
        <div className="tile"><div className="label">Perda</div><div className={`value ${k.failPct > 0.1 ? "danger-text" : ""}`}>{pct(k.failPct, 1)}</div>
          <div className="hint">{num(k.lost, 0)} peça(s){k.lostTrays ? ` · ${k.lostTrays} bandeja(s) inteira(s)` : ""}</div></div>
        <div className="tile"><div className="label">Custo das perdas</div><div className="value">{brl(k.lossCost)}</div><div className="hint">filamento, energia, máquina e mão de obra</div></div>
        <div className="tile"><div className="label">Custo por peça boa</div><div className="value">{k.costPerGood === null ? "—" : brl(k.costPerGood)}</div><div className="hint">já com as perdas</div></div>
        <div className="tile"><div className="label">Horas de máquina</div><div className="value">{num(k.hours, 0)} h</div><div className="hint">{kg(k.grams)} de filamento</div></div>
        <div className="tile"><div className="label">Tempo real × previsto</div><div className="value">{dev(k.hoursDev)}</div>
          <div className="hint">{k.withPlan ? `filamento ${dev(k.gramsDev)} · ${k.withPlan} bandeja(s) com previsão` : "inicie as bandejas para medir"}</div></div>
      </section>

      {empty ? <div className="card"><p className="muted" style={{ margin: 0 }}>Nenhuma bandeja finalizada neste período. Use <Link href="/app/producao/apontamentos">Apontamentos</Link> → Iniciar impressão.</p></div> : (<>
        <div className="grid grid-2" style={{ alignItems: "start" }}>
          <section className="card"><div className="card-head"><h2>Peças por semana</h2></div>
            <GroupedBars rows={weekRows} series={[{ name: "Boas", color: C1 }, { name: "Perdidas", color: C2 }]} format={(n) => num(n, 0)}
              label={`Peças boas e perdidas por semana: ${weekRows.map((r) => `${r.label} ${r.values[0]} boas e ${r.values[1]} perdidas`).join("; ")}`} /></section>
          <section className="card"><div className="card-head"><h2>Horas de máquina por semana</h2></div>
            <GroupedBars rows={hourRows} series={d.printers.map((p) => ({ name: p.name, color: printerColor.get(p.id)! }))} format={(n) => `${num(n, 0)} h`}
              label={`Horas por semana e máquina: ${hourRows.map((r) => `${r.label} ${r.values.map((v, i) => `${d.printers[i].name} ${num(v)} h`).join(", ")}`).join("; ")}`} /></section>
        </div>

        <div className="grid grid-2" style={{ alignItems: "start" }}>
          <section className="card"><div className="card-head"><h2>Por que perdemos peças</h2><span className="muted small">pelo custo perdido</span></div>
            {d.reasons.length ? <HBars rows={d.reasons.map((r) => ({ label: r.reason, value: r.cost, sub: `· ${r.pieces} peça(s) em ${r.trays} bandeja(s)`, tone: "danger" as const }))} format={brl} />
              : <p className="muted" style={{ margin: 0 }}>Nenhuma perda no período.</p>}</section>
          <section className="card"><div className="card-head"><h2>Máquinas</h2></div>
            <div className="table-wrap"><table className="table">
              <thead><tr><th>Máquina</th><th className="num">Horas</th><th className="num">Uso</th><th className="num">Perda</th><th className="num">R$/peça boa</th><th className="num">Real × previsto</th></tr></thead>
              <tbody>{d.printers.map((p) => (
                <tr key={p.id}><td><i style={{ display: "inline-block", width: 10, height: 10, borderRadius: 3, background: printerColor.get(p.id), marginRight: 6 }} />{p.name}
                  {p.running > 0 && <span className="badge info" style={{ marginLeft: 6 }}>imprimindo</span>}</td>
                  <td className="num">{num(p.hours, 0)} h</td><td className="num">{pct(p.use)}</td><td className="num">{pct(p.failPct, 1)}</td>
                  <td className="num">{p.costPerGood === null ? "—" : brl(p.costPerGood)}</td><td className="num">{dev(p.hoursDev)}</td></tr>))}</tbody>
            </table></div>
            <p className="muted small">Uso = horas imprimindo ÷ horas do período (24 h por dia).</p></section>
        </div>

        <section className="card"><div className="card-head"><h2>Por peça</h2></div>
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Peça</th><th>Máquina</th><th className="num">Bandejas</th><th className="num">Boas</th><th className="num">Perda</th><th className="num">R$/peça boa</th><th className="num">Tempo × previsto</th><th className="num">Filamento × previsto</th></tr></thead>
            <tbody>{d.pieces.map((p) => (
              <tr key={`${p.id}-${p.printer}`}><td>{p.name.replace(/^Guardião \d+ · /, "")}</td><td>{p.printer}</td><td className="num">{p.trays}</td><td className="num">{p.good}</td>
                <td className="num">{pct(p.failPct, 1)}</td><td className="num">{p.costPerGood === null ? "—" : brl(p.costPerGood)}</td>
                <td className="num">{dev(p.hoursDev)}</td><td className="num">{dev(p.gramsDev)}</td></tr>))}</tbody>
          </table></div></section>

        {d.recent.length > 0 && <section className="card"><div className="card-head"><h2>Últimas bandejas com previsão ou perda</h2></div>
          <div className="table-wrap"><table className="table">
            <thead><tr><th>#</th><th>Dia</th><th>Peça</th><th>Máquina</th><th className="num">Boas</th><th>Resultado</th><th className="num">Horas (prev. → real)</th><th className="num">Filamento (prev. → real)</th></tr></thead>
            <tbody>{d.recent.map((r) => (
              <tr key={r.number}><td>#{r.number}</td><td>{ddmm(r.day)}</td><td>{(r.item ?? "—").replace(/^Guardião \d+ · /, "")}</td><td>{r.printer}</td>
                <td className="num">{r.good}/{r.planned}</td>
                <td>{r.good === 0 ? <span className="badge danger">falhou</span> : r.good < r.planned ? <span className="badge warn">parcial</span> : <span className="badge ok">ok</span>}
                  {r.reason && <span className="sub">{r.reason}</span>}</td>
                <td className="num">{r.plannedHours ? `${num(r.plannedHours)} → ${num(r.hours)}` : num(r.hours)}</td>
                <td className="num">{r.plannedGrams ? `${num(r.plannedGrams, 0)} → ${num(r.grams, 0)} g` : `${num(r.grams, 0)} g`}</td></tr>))}</tbody>
          </table></div></section>}
      </>)}
    </>
  );
}
