import Link from "next/link";
import { cancelPackAction, cancelPrintAction, recordPackAction, recordPrintAction } from "@/app/actions/production";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { unitCostLabel } from "@/server/lib/cost";
import { ddmm } from "@/server/lib/dates";
import { formatBRL, parseMoney } from "@/server/lib/money";
import { formatOp, listProductionOrders } from "@/server/modules/production/op";
import { getParams, productionFormOptions, productionOverview } from "@/server/modules/production/production";
import { requireTenant } from "@/server/web/session";
import { CancelJobDialog, PackDialog, PrintDialog } from "../forms";
import { ProdTabs } from "../tabs";

export const metadata = { title: "Produção · Apontamentos" };
const num = (v: string | number, d = 1) => Number(v).toLocaleString("pt-BR", { maximumFractionDigits: d });

/** Chão de fábrica: o que saiu da impressora e da embalagem, com custo. */
export default async function Page() {
  const t = await requireTenant();
  if (!can(t, "production.read")) return <NoAccess />;
  const [ov, opt, params, openOps] = await Promise.all([productionOverview(t), productionFormOptions(t), getParams(t), listProductionOrders(t, { open: true })]);
  const m = ov.month;
  const failPct = m.planned ? Math.round(((m.planned - m.good) / m.planned) * 1000) / 10 : null;
  const exec = can(t, "production.execute"), planP = can(t, "production.plan");
  const ready = exec && opt.printers.length > 0;
  const printProps = { action: recordPrintAction, printable: opt.printable, filaments: opt.filaments, printers: opt.printers, units: opt.units, profiles: opt.profiles, today: ov.today };
  const packProps = { action: recordPackAction, packs: opt.packs, figures: opt.figures, units: opt.units, today: ov.today, laborSet: Number(params.laborHourCost) > 0 };
  return (
    <>
      <div className="page-head">
        <div><h1>Produção 3D</h1><p>Chão de fábrica: aponte cada bandeja que sai da impressora e cada lote de pacotes embalados.</p></div>
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          {ready && <PrintDialog {...printProps} label="Apontar bandeja avulsa" triggerClass="btn btn-ghost" />}
          {exec && opt.packs.length > 0 && <PackDialog {...packProps} />}
          {ready && <PrintDialog {...printProps} purpose="teste" label="Teste / protótipo" triggerClass="btn btn-ghost" />}
        </div>
      </div>
      <ProdTabs on="apontamentos" />
      {exec && opt.printers.length === 0 && (
        <div className="alert warn" style={{ marginBottom: 16 }}>Cadastre a impressora em <Link href="/app/producao/fichas">Cadastros</Link> para apontar bandejas.</div>
      )}
      {openOps.length > 0 && (
        <div className="strip" style={{ marginBottom: 16 }}>
          {openOps.map(({ op, done }) => (
            <Link key={op.id} href={`/app/producao/op/${op.id}`} className="strip-item">
              <b>{formatOp(op.number)} · {op.snapshot.itemName.replace(/^Guardião \d+ · /, "")}</b>
              <span>{done.trays} de {op.trays} bandeja(s) · apontar pela OP</span>
              <progress value={done.trays} max={op.trays} aria-label={`Andamento da ${formatOp(op.number)}`} />
            </Link>
          ))}
        </div>
      )}

      <section className="tiles cols-6" aria-label="Produção do mês">
        <div className="tile ok"><div className="label">Peças boas</div><div className="value">{m.good}</div><div className="hint">no mês</div></div>
        <div className={`tile ${failPct !== null && failPct > 10 ? "danger" : ""}`}><div className="label">Falha</div>
          <div className="value">{failPct === null ? "—" : `${num(failPct)}%`}</div><div className="hint">{m.planned - m.good} de {m.planned} peças</div></div>
        <div className="tile"><div className="label">Horas de máquina</div><div className="value">{num(m.hours)}</div><div className="hint">impressas no mês</div></div>
        <div className="tile"><div className="label">Filamento</div><div className="value">{num(Number(m.grams) / 1000, 2)} kg</div><div className="hint">consumido</div></div>
        <div className="tile"><div className="label">Custo impresso</div><div className="value sm">{formatBRL(parseMoney(m.cost))}</div>
          <div className="hint">{m.good ? `${formatBRL(parseMoney(m.cost) / BigInt(m.good))} por peça boa` : "—"}{m.tests ? ` · testes ${formatBRL(parseMoney(m.test_cost))}` : ""}</div></div>
        <div className="tile warn"><div className="label">Pacotes</div><div className="value">{m.packed}</div><div className="hint">embalados no mês</div></div>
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
                  <div className="menu-pop"><CancelJobDialog action={cancelPrintAction} id={j.id} what="bandeja"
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
