import Link from "next/link";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { productionCosts } from "@/server/modules/pricing/pricing";
import { packCost } from "@/server/modules/pricing/calc";
import { requireTenant } from "@/server/web/session";
import { ProdTabs } from "../tabs";

export const metadata = { title: "Produção · Custos" };

const brl = (v: number | null | undefined) => (v === null || v === undefined ? "—" : v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }));
const num1 = (v: number) => v.toLocaleString("pt-BR", { maximumFractionDigits: 1 });
const pct = (v: number) => `${v.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;

export default async function Page() {
  const t = await requireTenant();
  if (!can(t, "costs.read")) return <NoAccess />;
  const { scenario: s, facts: f, pieces } = await productionCosts(t);
  const pc = packCost(s.costs);
  const parts = [
    { label: "Filamento", v: pc.filament }, { label: "Máquina (desgaste)", v: pc.machine }, { label: "Energia", v: pc.energy },
    { label: `Falha (${pct(s.costs.failPct)})`, v: pc.failure }, { label: "Pacotinho (sachê)", v: pc.sachet }, { label: "Ficha", v: pc.card },
    { label: `Limpeza (${num1(s.costs.cleanMinutes ?? 0)} min)`, v: pc.cleanLabor }, { label: `Embalagem (${num1(s.costs.packMinutes)} min)`, v: pc.packLabor },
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
          {f.hourValue === 0 && <div><b>A hora de mão de obra está em R$ 0.</b> Limpar e embalar custam: sem isso o custo parece menor do que é.</div>}
          {(lowKwh || f.kwh === 0) && <div><b>Energia a {brl(f.kwh)}/kWh.</b> Em SC, com impostos, a conta costuma passar de R$ 0,80. Confira na fatura.</div>}
          <div style={{ marginTop: 4 }}><Link href="/app/producao/fichas">Ajustar em Produção › Cadastros</Link></div>
        </div>
      )}

      <section className="fin-kpis" aria-label="Resumo de custos">
        <div className="tile"><div className="label">Pacote (calculado)</div><div className="value sm">{brl(pc.total)}</div><div className="hint">Guardião médio + sachê + ficha + limpeza + embalagem</div></div>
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
          impressora {brl(s.costs.printerHour)}/h de desgaste + {s.costs.printerWatts} W · mão de obra {brl(s.costs.hourValue)}/h.
        </p>
      </section>

      {s.costs.hourValue > 0 && (() => {
        const L = f.labor, mins = (s.costs.cleanMinutes ?? 0) + s.costs.packMinutes;
        const monthly = L.salary ? L.salary * (1 + L.chargesPct / 100) : s.costs.hourValue * L.hoursMonth;
        const capacity = mins > 0 ? Math.floor((L.hoursMonth * 60) / mins) : 0;
        const atVolume = L.packsPerMonth > 0 ? monthly / L.packsPerMonth : null;
        return (
          <section className="card" style={{ marginTop: 16 }}>
            <div className="card-head"><h2>Mão de obra</h2><span className="muted small">{L.salary ? `salário ${brl(L.salary)} + ${num1(L.chargesPct)}% de encargos` : "pela hora informada"} ÷ {num1(L.hoursMonth)} h</span></div>
            <div className="fin-kpis" style={{ marginTop: 0 }}>
              <div className="tile"><div className="label">Funcionário por mês</div><div className="value sm">{brl(monthly)}</div><div className="hint">{brl(s.costs.hourValue)} por hora</div></div>
              <div className="tile"><div className="label">Por pacote (pelo tempo)</div><div className="value sm">{brl(pc.labor)}</div><div className="hint">{num1(mins)} min: limpeza + embalagem · é o que entra no preço</div></div>
              <div className="tile"><div className="label">Capacidade de 1 pessoa</div><div className="value sm">{capacity.toLocaleString("pt-BR")}</div><div className="hint">pacotes por mês, só limpando e embalando</div></div>
              <div className={`tile ${atVolume !== null && atVolume > pc.labor * 2 ? "warn" : ""}`}><div className="label">Por pacote (no volume de hoje)</div>
                <div className="value sm">{atVolume === null ? "—" : brl(atVolume)}</div>
                <div className="hint">{L.packsPerMonth > 0 ? `${L.packsPerMonth.toLocaleString("pt-BR")} pacotes/mês (média de 3 meses)` : "sem embalagens nos últimos 3 meses"}</div></div>
            </div>
            <p className="muted small" style={{ marginBottom: 0 }}>O preço usa o custo pelo tempo. Enquanto o volume não ocupa a pessoa, a diferença (salário ÷ pacotes) sai das despesas fixas e do lucro.
              {L.realPackMinutes !== null && <> Tempo anotado nas embalagens: {num1(L.realPackMinutes)} min por pacote.</>}</p>
          </section>
        );
      })()}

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
