import Link from "next/link";
import { adjustPrintAction, cancelPackAction, cancelPrintAction } from "@/app/actions/production";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { unitCostLabel } from "@/server/lib/cost";
import { ddmm } from "@/server/lib/dates";
import { formatBRL, parseMoney } from "@/server/lib/money";
import { formatOp } from "@/server/modules/production/op";
import { FAILURE_REASONS, productionFormOptions, productionOverview } from "@/server/modules/production/production";
import { requireTenant } from "@/server/web/session";
import { AdjustDialog, CancelJobDialog } from "../forms";
import { ProdTabs } from "../tabs";

export const metadata = { title: "Produção · Histórico" };
const num = (v: string | number, d = 1) => Number(v).toLocaleString("pt-BR", { maximumFractionDigits: d });

/** Histórico: o que saiu da impressora e da embalagem, com custo (corrigir e cancelar ficam aqui). */
export default async function Page() {
  const t = await requireTenant();
  if (!can(t, "production.read")) return <NoAccess />;
  const [ov, opt] = await Promise.all([productionOverview(t), productionFormOptions(t)]);
  const m = ov.month;
  const failPct = m.planned ? Math.round(((m.planned - m.good) / m.planned) * 1000) / 10 : null;
  const planP = can(t, "production.plan");
  return (
    <>
      <div className="page-head">
        <div><h1>Produção 3D</h1><p>Histórico: tudo o que saiu da máquina e da embalagem, com custo. Para imprimir ou embalar, use a <Link href="/app/producao">Esteira</Link>.</p></div>
      </div>
      <ProdTabs on="historico" />
      <section className="tiles cols-6" aria-label="Produção do mês">
        <div className="tile ok"><div className="label">Peças boas</div><div className="value">{m.good}</div><div className="hint">no mês</div></div>
        <div className={`tile ${failPct !== null && failPct > 10 ? "danger" : ""}`}><div className="label">Falha</div>
          <div className="value">{failPct === null ? "—" : `${num(failPct)}%`}</div><div className="hint">{m.planned - m.good} de {m.planned} na impressora{m.finishing_lost ? ` · +${m.finishing_lost} no acabamento (${formatBRL(parseMoney(m.finishing_lost_value))})` : ""}</div></div>
        <div className="tile"><div className="label">Horas de máquina</div><div className="value">{num(m.hours)}</div><div className="hint">impressas no mês</div></div>
        <div className="tile"><div className="label">Filamento</div><div className="value">{num(Number(m.grams) / 1000, 2)} kg</div><div className="hint">consumido</div></div>
        <div className="tile"><div className="label">Custo impresso</div><div className="value sm">{formatBRL(parseMoney(m.cost))}</div>
          <div className="hint">{m.good ? `${formatBRL(parseMoney(m.cost) / BigInt(m.good))} por peça boa` : "—"}{m.tests ? ` · testes ${formatBRL(parseMoney(m.test_cost))}` : ""}</div></div>
        <div className="tile warn"><div className="label">Pacotes</div><div className="value">{m.packed}</div><div className="hint">embalados no mês{Number(m.packing_lost_value) > 0 ? ` · perdas ${formatBRL(parseMoney(m.packing_lost_value))}` : ""}</div></div>
      </section>


      <section className="card" style={{ marginTop: 16 }}>
        <div className="card-head"><h2>Bandejas</h2><span className="muted small">últimas 30</span></div>
        {ov.prints.length === 0 ? <p className="muted">Nenhuma bandeja apontada ainda.</p> : (
          <div className="table-wrap"><table className="job-table">
            <thead><tr><th>#</th><th>Data</th><th>Peça</th><th>Boas</th><th>Horas · gramas</th><th className="num">Custo</th><th className="num">Por peça boa</th>{planP && <th />}</tr></thead>
            <tbody>{ov.prints.map(({ j, sku, name, printer, filaments, opNumber }) => (
              <tr key={j.id} className={j.status === "cancelado" ? "archived" : undefined}>
                <td className="muted">{j.number}</td><td className="nowrap">{ddmm(j.printedOn)}</td>
                <td>{j.purpose === "teste" ? <><span className="badge warn">teste</span> {j.testLabel}{j.notes && <span className="sub">{j.notes}</span>}</> : <b>{name ?? sku}</b>}
                  <span className="sub">{[sku, printer].filter(Boolean).join(" · ")}</span>
                  {j.productionOrderId && opNumber && <span className="sub"><Link href={`/app/producao/op/${j.productionOrderId}`}>{formatOp(opNumber)}</Link></span>}
                  {j.status === "cancelado" && <span className="badge danger">cancelada</span>}</td>
                <td>{j.good} de {j.planned}{j.planned > j.good && <span className="sub">{j.planned - j.good} falha(s)</span>}{j.purpose === "teste" && <span className="sub">não entra no estoque</span>}</td>
                <td>{num(j.hours)} h · {num(j.grams, 0)} g
                  {filaments.length > 1 && filaments.map((f) => <span key={f.name} className="sub">{f.name}: {num(f.grams, 0)} g</span>)}
                  {filaments.length === 1 && <span className="sub">{filaments[0].name}</span>}</td>
                <td className="num money">{formatBRL(parseMoney(j.totalCost))}<span className="sub">filamento {formatBRL(parseMoney(j.filamentCost))} · máquina {formatBRL(parseMoney(j.machineCost))}</span></td>
                <td className="num money">{j.purpose === "teste" ? <span className="sub">desenvolvimento</span> : j.unitCost ? unitCostLabel(j.unitCost, "un") : "—"}</td>
                {planP && <td>{j.status === "lancado" && <details className="row-menu"><summary aria-label={`Mais ações: bandeja ${j.number}`}>⋯</summary>
                  <div className="menu-pop"><AdjustDialog action={adjustPrintAction} reasons={FAILURE_REASONS} today={ov.today}
                    printers={opt.printers} units={opt.units} filaments={opt.filaments}
                    job={{ id: j.id, number: j.number, title: j.purpose === "teste" ? `Teste · ${j.testLabel}` : (name ?? sku ?? "Peça").replace(/^Guardião \d+ · /, ""),
                      purpose: j.purpose as "producao" | "teste", printerId: j.printerId, unitId: j.unitId, printedOn: j.printedOn, planned: j.planned, good: j.good, hours: j.hours,
                      notes: j.notes, failureReason: j.failureReason,
                      fils: filaments.length ? filaments.map((f) => ({ itemId: f.itemId, grams: f.grams })) : [{ itemId: j.filamentItemId, grams: j.grams }] }} />
                    {can(t, "audit.read") && <Link className="btn btn-ghost btn-sm" href={`/app/auditoria?registro=${j.id}`}>Histórico</Link>}
                    <CancelJobDialog action={cancelPrintAction} id={j.id} what="bandeja"
                    warn="Cancelar devolve o filamento ao estoque (e tira as peças, se era produção)." /></div></details>}</td>}
              </tr>))}</tbody>
          </table></div>
        )}
      </section>

      <section className="card" style={{ marginTop: 16 }}>
        <div className="card-head"><h2>Embalagens</h2><span className="muted small">últimas 20</span></div>
        {ov.packs.length === 0 ? <p className="muted">Nenhuma embalagem apontada ainda.</p> : (
          <div className="table-wrap"><table className="job-table">
            <thead><tr><th>#</th><th>Data</th><th>Pacote</th><th className="num">Qtd</th><th className="num">Materiais</th><th className="num">Mão de obra</th><th className="num">Por pacote</th>{planP && <th />}</tr></thead>
            <tbody>{ov.packs.map(({ j, sku }) => (
              <tr key={j.id} className={j.status === "cancelado" ? "archived" : undefined}>
                <td className="muted">{j.number}</td><td className="nowrap">{ddmm(j.packedOn)}</td><td><b>{sku}</b>{j.status === "cancelado" && <span className="badge danger">cancelada</span>}</td>
                <td className="num">{j.qty}</td><td className="num money">{formatBRL(parseMoney(j.materialsCost))}</td>
                <td className="num money">{formatBRL(parseMoney(j.laborCost))}{j.minutes && <span className="sub">{num(j.minutes)} min</span>}</td>
                <td className="num money"><b>{unitCostLabel(j.unitCost, "un")}</b></td>
                {planP && <td>{j.status === "lancado" && <details className="row-menu"><summary aria-label={`Mais ações: embalagem ${j.number}`}>⋯</summary>
                  <div className="menu-pop"><CancelJobDialog action={cancelPackAction} id={j.id} what="embalagem"
                    warn="Cancelar tira os pacotes e devolve sachê, ficha e figuras ao estoque." /></div></details>}</td>}
              </tr>))}</tbody>
          </table></div>
        )}
      </section>
    </>
  );
}
