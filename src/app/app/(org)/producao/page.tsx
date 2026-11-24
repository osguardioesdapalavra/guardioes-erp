import Link from "next/link";
import { cancelPackAction, cancelPrintAction, recordPackAction, recordPrintAction } from "@/app/actions/production";
import { ActionForm, Field, Submit } from "@/app/ui/forms";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { unitCostLabel } from "@/server/lib/cost";
import { ddmm } from "@/server/lib/dates";
import { formatBRL, parseMoney } from "@/server/lib/money";
import { getParams, productionFormOptions, productionOverview } from "@/server/modules/production/production";
import { requireTenant } from "@/server/web/session";
import { PackForm, PrintForm } from "./forms";

export const metadata = { title: "Produção 3D" };
const num = (v: string | number, d = 1) => Number(v).toLocaleString("pt-BR", { maximumFractionDigits: d });

export default async function Page() {
  const t = await requireTenant();
  if (!can(t, "production.read")) return <NoAccess />;
  const [ov, opt, params] = await Promise.all([productionOverview(t), productionFormOptions(t), getParams(t)]);
  const m = ov.month;
  const failPct = m.planned ? Math.round(((m.planned - m.good) / m.planned) * 1000) / 10 : null;
  const exec = can(t, "production.execute"), plan = can(t, "production.plan");
  return (
    <>
      <div className="page-head">
        <div><h1>Produção 3D</h1><p>Cada bandeja e cada embalagem lançada mexe no estoque e no custo de verdade.</p></div>
        {plan && <Link className="btn btn-ghost" href="/app/producao/fichas">Impressoras e fichas técnicas</Link>}
      </div>

      <section className="tiles" style={{ gridTemplateColumns: "repeat(6, minmax(0, 1fr))" }} aria-label="Produção do mês">
        <div className="tile ok"><div className="label">Peças boas</div><div className="value">{m.good}</div><div className="hint">no mês</div></div>
        <div className={`tile ${failPct !== null && failPct > 10 ? "danger" : ""}`}><div className="label">Falha</div>
          <div className="value">{failPct === null ? "—" : `${num(failPct)}%`}</div><div className="hint">{m.planned - m.good} de {m.planned} peças</div></div>
        <div className="tile"><div className="label">Horas de máquina</div><div className="value">{num(m.hours)}</div><div className="hint">impressas no mês</div></div>
        <div className="tile"><div className="label">Filamento</div><div className="value">{num(Number(m.grams) / 1000, 2)} kg</div><div className="hint">consumido</div></div>
        <div className="tile"><div className="label">Custo impresso</div><div className="value sm">{formatBRL(parseMoney(m.cost))}</div>
          <div className="hint">{m.good ? `${formatBRL(parseMoney(m.cost) / BigInt(m.good))} por peça boa` : "—"}{m.tests ? ` · testes ${formatBRL(parseMoney(m.test_cost))}` : ""}</div></div>
        <div className="tile warn"><div className="label">Pacotes</div><div className="value">{m.packed}</div><div className="hint">embalados no mês</div></div>
      </section>

      {exec && (opt.printers.length === 0 ? (
        <div className="alert warn" style={{ marginTop: 16 }}>Cadastre a impressora em <Link href="/app/producao/fichas">Impressoras e fichas técnicas</Link> para apontar bandejas.</div>
      ) : (
        <div className="grid grid-2" style={{ marginTop: 16 }}>
          <section className="card" style={{ marginTop: 0 }}>
            <div className="card-head"><h2>Apontar bandeja</h2></div>
            <PrintForm action={recordPrintAction} printable={opt.printable} filaments={opt.filaments} printers={opt.printers} units={opt.units}
              profiles={opt.profiles} today={ov.today} />
          </section>
          <section className="card" style={{ marginTop: 0 }}>
            <div className="card-head"><h2>Embalar pacotes</h2></div>
            {opt.packs.length === 0 ? <p className="muted">Nenhum item com composição (ex.: PACOTE-ORIGEM = sachê + ficha).</p>
              : <PackForm action={recordPackAction} packs={opt.packs} figures={opt.figures} units={opt.units} today={ov.today} laborSet={Number(params.laborHourCost) > 0} />}
            <p className="muted small" style={{ marginTop: 10 }}>O sachê e a ficha saem do estoque sozinhos (pela composição do pacote). O pacote entra com o custo de tudo que foi dentro.</p>
          </section>
        </div>
      ))}

      <section className="card" style={{ marginTop: 16 }}>
        <div className="card-head"><h2>Bandejas</h2></div>
        {ov.prints.length === 0 ? <p className="muted">Nenhuma bandeja apontada ainda.</p> : (
          <div className="table-wrap"><table>
            <thead><tr><th>#</th><th>Data</th><th>Peça</th><th>Impressora</th><th>Boas</th><th>Horas · gramas</th><th>Custo</th><th>Por peça boa</th>{plan && <th />}</tr></thead>
            <tbody>{ov.prints.map(({ j, sku, printer, filaments }) => (
              <tr key={j.id} className={j.status === "cancelado" ? "archived" : undefined}>
                <td>{j.number}</td><td>{ddmm(j.printedOn)}</td>
                <td>{j.purpose === "teste" ? <><span className="badge warn">teste</span> {j.testLabel}{sku && <span className="sub">{sku}</span>}{j.notes && <span className="sub">{j.notes}</span>}</> : <b>{sku}</b>}
                  {j.status === "cancelado" && <span className="badge danger">cancelada</span>}</td>
                <td>{printer}</td><td>{j.good} de {j.planned}{j.planned > j.good && <span className="sub">{j.planned - j.good} falha(s)</span>}{j.purpose === "teste" && <span className="sub">não entra no estoque</span>}</td>
                <td>{num(j.hours)} h · {num(j.grams, 0)} g
                  {filaments.map((f) => <span key={f.name} className="sub">{f.name}: {num(f.grams, 0)} g</span>)}</td>
                <td className="money">{formatBRL(parseMoney(j.totalCost))}<span className="sub">filamento {formatBRL(parseMoney(j.filamentCost))} · máquina {formatBRL(parseMoney(j.machineCost))}</span></td>
                <td className="money">{j.purpose === "teste" ? <span className="sub">desenvolvimento</span> : j.unitCost ? unitCostLabel(j.unitCost, "un") : "—"}</td>
                {plan && <td>{j.status === "lancado" && <details><summary className="btn btn-ghost btn-sm">Cancelar</summary>
                  <ActionForm action={cancelPrintAction} confirm="Cancelar devolve o filamento ao estoque (e tira as peças, se era produção). Continuar?">
                    <input type="hidden" name="id" value={j.id} /><Field name="reason" label="Motivo" required />
                    <div><Submit className="btn btn-danger btn-sm">Cancelar bandeja</Submit></div></ActionForm></details>}</td>}
              </tr>))}</tbody>
          </table></div>
        )}
      </section>

      <section className="card" style={{ marginTop: 16 }}>
        <div className="card-head"><h2>Embalagens</h2></div>
        {ov.packs.length === 0 ? <p className="muted">Nenhuma embalagem apontada ainda.</p> : (
          <div className="table-wrap"><table>
            <thead><tr><th>#</th><th>Data</th><th>Pacote</th><th>Qtd</th><th>Materiais</th><th>Mão de obra</th><th>Por pacote</th>{plan && <th />}</tr></thead>
            <tbody>{ov.packs.map(({ j, sku }) => (
              <tr key={j.id} className={j.status === "cancelado" ? "archived" : undefined}>
                <td>{j.number}</td><td>{ddmm(j.packedOn)}</td><td><b>{sku}</b>{j.status === "cancelado" && <span className="badge danger">cancelada</span>}</td>
                <td>{j.qty}</td><td className="money">{formatBRL(parseMoney(j.materialsCost))}</td>
                <td className="money">{formatBRL(parseMoney(j.laborCost))}{j.minutes && <span className="sub">{num(j.minutes)} min</span>}</td>
                <td className="money"><b>{unitCostLabel(j.unitCost, "un")}</b></td>
                {plan && <td>{j.status === "lancado" && <details><summary className="btn btn-ghost btn-sm">Cancelar</summary>
                  <ActionForm action={cancelPackAction} confirm="Cancelar tira os pacotes e devolve sachê, ficha e figuras. Continuar?">
                    <input type="hidden" name="id" value={j.id} /><Field name="reason" label="Motivo" required />
                    <div><Submit className="btn btn-danger btn-sm">Cancelar embalagem</Submit></div></ActionForm></details>}</td>}
              </tr>))}</tbody>
          </table></div>
        )}
      </section>
    </>
  );
}

