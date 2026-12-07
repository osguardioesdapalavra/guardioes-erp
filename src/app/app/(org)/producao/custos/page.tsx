import Link from "next/link";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { productionCosts } from "@/server/modules/pricing/pricing";
import { packCost } from "@/server/modules/pricing/calc";
import { requireTenant } from "@/server/web/session";
import { ProdTabs } from "../tabs";

export const metadata = { title: "Produção · Custos" };

const brl = (v: number | null | undefined) => (v === null || v === undefined ? "—" : v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }));
const pct = (v: number) => `${v.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;

export default async function Page() {
  const t = await requireTenant();
  if (!can(t, "costs.read")) return <NoAccess />;
  const { scenario: s, facts: f, pieces } = await productionCosts(t);
  const pc = packCost(s.costs);
  const parts = [
    { label: "Filamento", v: pc.filament }, { label: "Máquina (desgaste)", v: pc.machine }, { label: "Energia", v: pc.energy },
    { label: `Falha (${pct(s.costs.failPct)})`, v: pc.failure }, { label: "Pacotinho (sachê)", v: pc.sachet }, { label: "Ficha", v: pc.card },
    { label: "Montagem (mão de obra)", v: pc.labor },
  ];
  const lowKwh = f.kwh > 0 && f.kwh < 0.6;
  return (
    <>
      <div className="page-head">
        <div><h1>Produção</h1><p>Quanto custa produzir cada Guardião e cada pacote, com os números reais do sistema.</p></div>
        <Link className="btn" href="/app/financeiro/preco">Simular preço de venda →</Link>
      </div>
      <ProdTabs on="custos" />

      {(f.hourValue === 0 || lowKwh || f.kwh === 0) && (
        <div className="alert warn" role="status" style={{ marginBottom: 14 }}>
          {f.hourValue === 0 && <div><b>Sua hora de trabalho está em R$ 0.</b> Montar e embalar custam: sem isso o custo parece menor do que é.</div>}
          {(lowKwh || f.kwh === 0) && <div><b>Energia a {brl(f.kwh)}/kWh.</b> Em SC, com impostos, a conta costuma passar de R$ 0,80. Confira na fatura.</div>}
          <div style={{ marginTop: 4 }}><Link href="/app/producao/fichas">Ajustar em Produção › Cadastros</Link></div>
        </div>
      )}

      <section className="fin-kpis" aria-label="Resumo de custos">
        <div className="tile"><div className="label">Pacote (calculado)</div><div className="value sm">{brl(pc.total)}</div><div className="hint">Guardião médio + sachê + ficha + montagem</div></div>
        <div className="tile"><div className="label">Pacote (custo médio do estoque)</div><div className="value sm">{brl(f.pack?.avgCost)}</div><div className="hint">o que o estoque registrou nas montagens</div></div>
        <div className="tile"><div className="label">Guardião médio</div><div className="value sm">{brl(f.guardianAvg)}</div><div className="hint">{pieces.filter((p) => p.total !== null).length} fichas com custo</div></div>
        <div className="tile"><div className="label">Falha de produção</div><div className="value sm">{f.realFail === null ? "—" : pct(f.realFail)}</div><div className="hint">real dos últimos 6 meses · simulação usa {pct(s.costs.failPct)}</div></div>
      </section>

      <section className="card" style={{ marginTop: 16 }}>
        <div className="card-head"><h2>Do que é feito o custo de um pacote</h2></div>
        <div className="cost-bar" aria-hidden="true">
          {parts.filter((p) => p.v > 0).map((p, i) => <span key={p.label} className={`seg s${i}`} style={{ flex: p.v }} title={`${p.label}: ${brl(p.v)}`} />)}
        </div>
        <table className="table compact" style={{ marginTop: 10 }}>
          <tbody>
            {parts.map((p, i) => (
              <tr key={p.label}><td><span className={`dot s${i}`} /> {p.label}</td><td className="num">{brl(p.v)}</td><td className="num muted">{pc.total > 0 ? pct((p.v / pc.total) * 100) : ""}</td></tr>
            ))}
            <tr className="total"><td><b>Total por pacote</b></td><td className="num"><b>{brl(pc.total)}</b></td><td /></tr>
          </tbody>
        </table>
        <p className="muted small" style={{ marginBottom: 0 }}>
          Médias das fichas: {s.costs.gramsPerPiece} g e {s.costs.minutesPerPiece} min de máquina por Guardião · filamento {brl(s.costs.filamentKg)}/kg ·
          impressora {brl(s.costs.printerHour)}/h de desgaste + {s.costs.printerWatts} W · montagem {s.costs.packMinutes} min por pacote a {brl(s.costs.hourValue)}/h.
        </p>
      </section>

      <section className="card" style={{ marginTop: 16 }}>
        <div className="card-head"><h2>Custo por Guardião</h2><span className="muted small">pela ficha de bandeja padrão; a falha já encarece cada peça boa</span></div>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Guardião</th><th>Impressora</th><th className="num">Peças boas/bandeja</th><th className="num">g/peça</th><th className="num">min/peça</th>
              <th className="num">Filamento</th><th className="num">Máquina</th><th className="num">Energia</th><th className="num">Falha</th><th className="num">Custo/peça</th><th className="num">Custo médio real</th></tr></thead>
            <tbody>
              {pieces.map((p) => (
                <tr key={p.sku}>
                  <td>{p.name}</td><td className="muted">{p.printer ?? "—"}</td><td className="num">{p.good} de {p.units}</td>
                  <td className="num">{p.gramsPerPiece}</td><td className="num">{p.minutesPerPiece}</td>
                  <td className="num">{brl(p.filament)}</td><td className="num">{brl(p.machine)}</td><td className="num">{brl(p.energy)}</td><td className="num">{brl(p.failure)}</td>
                  <td className="num"><b>{brl(p.total)}</b></td><td className="num muted">{brl(p.avgCost)}</td>
                </tr>
              ))}
              {pieces.length === 0 && <tr><td colSpan={11} className="muted">Nenhuma ficha de bandeja padrão. Cadastre em Produção › Cadastros.</td></tr>}
            </tbody>
          </table>
        </div>
        <p className="muted small" style={{ marginBottom: 0 }}>“Custo médio real” é o que o estoque registrou nos apontamentos. Diferença grande indica ficha desatualizada ou falhas fora do comum.</p>
      </section>

      <section className="card" style={{ marginTop: 16 }}>
        <div className="card-head"><h2>Kits</h2></div>
        <table className="table compact">
          <thead><tr><th>Oferta</th><th className="num">Pacotes</th><th className="num">Custo de produção</th><th className="num">Preço do site</th><th className="num">Custo ÷ preço</th></tr></thead>
          <tbody>
            {s.offers.map((o) => {
              const c = pc.total * o.packs, p = o.prices.site ?? null;
              return <tr key={o.key}><td>{o.key} · {o.label}</td><td className="num">{o.packs}</td><td className="num">{brl(c)}</td><td className="num">{brl(p)}</td>
                <td className="num">{p ? pct((c / p) * 100) : "—"}</td></tr>;
            })}
          </tbody>
        </table>
      </section>
    </>
  );
}
