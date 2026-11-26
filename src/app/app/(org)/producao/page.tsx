import Link from "next/link";
import { cancelPackAction, cancelPrintAction, recordPackAction, recordPrintAction } from "@/app/actions/production";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { unitCostLabel } from "@/server/lib/cost";
import { ddmm } from "@/server/lib/dates";
import { formatBRL, parseMoney } from "@/server/lib/money";
import { getParams, productionFormOptions, productionOverview } from "@/server/modules/production/production";
import { productionPlan } from "@/server/modules/production/plan";
import { requireTenant } from "@/server/web/session";
import { CancelJobDialog, PackDialog, PrintDialog } from "./forms";

export const metadata = { title: "Produção 3D" };
const num = (v: string | number, d = 1) => Number(v).toLocaleString("pt-BR", { maximumFractionDigits: d });
const kg = (g: number) => (g >= 1000 ? `${num(g / 1000, 2)} kg` : `${num(g, 0)} g`);

export default async function Page() {
  const t = await requireTenant();
  if (!can(t, "production.read")) return <NoAccess />;
  const [ov, opt, params, plan] = await Promise.all([productionOverview(t), productionFormOptions(t), getParams(t), productionPlan(t)]);
  const m = ov.month;
  const failPct = m.planned ? Math.round(((m.planned - m.good) / m.planned) * 1000) / 10 : null;
  const exec = can(t, "production.execute"), planP = can(t, "production.plan");
  const ready = exec && opt.printers.length > 0;
  const printProps = { action: recordPrintAction, printable: opt.printable, filaments: opt.filaments, printers: opt.printers, units: opt.units, profiles: opt.profiles, today: ov.today };
  const packProps = { action: recordPackAction, packs: opt.packs, figures: opt.figures, units: opt.units, today: ov.today, laborSet: Number(params.laborHourCost) > 0 };
  const tot = plan.totals;
  const toBuy = [...plan.materials.filter((x) => x.missing > 0).map((x) => ({ name: x.name, txt: `${num(x.missing, 0)} ${x.unit}` })),
    ...plan.filament.filter((x) => x.missing > 0).map((x) => ({ name: x.name, txt: kg(x.missing) }))];
  return (
    <>
      <div className="page-head">
        <div><h1>Produção 3D</h1><p>O que imprimir e embalar para os pedidos pagos, e quanto custou o que já saiu da impressora.</p></div>
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          {ready && <PrintDialog {...printProps} />}
          {exec && opt.packs.length > 0 && <PackDialog {...packProps} />}
          {ready && <PrintDialog {...printProps} purpose="teste" label="Teste / protótipo" triggerClass="btn btn-ghost" />}
          {planP && <Link className="btn btn-ghost" href="/app/producao/fichas">Impressoras e fichas</Link>}
        </div>
      </div>
      {exec && opt.printers.length === 0 && (
        <div className="alert warn" style={{ marginBottom: 16 }}>Cadastre a impressora em <Link href="/app/producao/fichas">Impressoras e fichas</Link> para apontar bandejas.</div>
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

      <div className="grid-curve" style={{ marginTop: 16 }}>
        <section className="card" style={{ marginTop: 0 }}>
          <div className="card-head"><h2>O que produzir</h2><span className="muted small">pedidos pagos da pré-venda</span></div>
          {plan.orders === 0 ? (
            <div className="empty" style={{ padding: "18px 0" }}><h3>Nenhum pedido pago esperando produção</h3>
              <p className="muted">Quando entrar pedido pago da pré-venda, aqui aparece o que imprimir, o que embalar e o que comprar. Enquanto isso, use o estoque de figuras ao lado para manter os Guardiões equilibrados.</p></div>
          ) : (
            <>
              <ol className="steps">
                <li className={tot.figuresToPrint ? "todo" : "done"}><b>Imprimir</b>
                  <span>{tot.figuresToPrint ? `${tot.figuresToPrint} figura(s) · ${tot.trays} bandeja(s) · ${num(tot.hours)} h · ${kg(tot.grams)}` : "nada: as figuras em estoque bastam"}</span></li>
                <li className={tot.packsToMake ? "todo" : "done"}><b>Embalar</b>
                  <span>{tot.packsToMake ? `${tot.packsToMake} pacote(s)` : "nada: os pacotes prontos bastam"}</span></li>
                <li className={toBuy.length ? "warn" : "done"}><b>Comprar</b>
                  <span>{toBuy.length ? toBuy.map((x) => `${x.name} (${x.txt})`).join(" · ") : "nada: material e filamento suficientes"}</span></li>
              </ol>
              <p className="muted small" style={{ margin: "4px 0 12px" }}>
                {plan.orders} pedido(s) pago(s) · {plan.packs.reduce((a, p) => a + p.needed, 0)} pacote(s) no total, {plan.packs.reduce((a, p) => a + Math.min(p.free, p.needed), 0)} já pronto(s).
                {tot.hours > 0 && plan.printers > 0 && <> A impressão leva cerca de <b>{plan.days} dia(s)</b> com {plan.printers} impressora(s) a {plan.hoursPerDay} h/dia.</>}
                {plan.deadline && <> Envio do {plan.deadline.lot} em <b>{ddmm(plan.deadline.on)}</b> ({plan.deadline.days} dia(s)).</>}
              </p>
              {plan.late && <div className="alert error" style={{ marginBottom: 12 }}>No ritmo de {plan.hoursPerDay} h/dia a impressão não termina antes do envio. Aumente as horas por dia ou use mais impressoras.</div>}
              {tot.noProfile.length > 0 && <div className="alert warn" style={{ marginBottom: 12 }}>Sem ficha técnica (não dá para calcular bandejas): {tot.noProfile.join(", ")}. <Link href="/app/producao/fichas">Cadastrar fichas</Link></div>}

              {plan.print.length > 0 && (
                <div className="table-wrap"><table className="plan-table">
                  <thead><tr><th>Imprimir</th><th className="num">Em estoque</th><th className="num">Imprimir</th><th className="num">Bandejas</th><th>Tempo · filamento</th>{ready && <th />}</tr></thead>
                  <tbody>{plan.print.map((p) => (
                    <tr key={p.id}>
                      <td><b>{p.name}</b><span className="sub">{p.sku}</span></td>
                      <td className="num">{p.free}</td><td className="num"><b>{p.qty}</b></td>
                      <td className="num">{p.trays ?? "—"}{p.perTray && <span className="sub">{p.perTray}/bandeja</span>}</td>
                      <td>{p.hours !== null ? `${num(p.hours)} h · ${kg(p.grams ?? 0)}` : <span className="muted">sem ficha</span>}{p.filament && <span className="sub">{p.filament}</span>}</td>
                      {ready && <td className="nowrap"><PrintDialog {...printProps} itemId={p.id} label="Apontar" triggerClass="btn btn-ghost btn-sm" /></td>}
                    </tr>))}</tbody>
                </table></div>
              )}
              {plan.packs.some((p) => p.missing > 0) && (
                <div className="table-wrap" style={{ marginTop: 12 }}><table className="plan-table">
                  <thead><tr><th>Embalar</th><th className="num">Pedidos precisam</th><th className="num">Prontos</th><th className="num">Faltam</th>{exec && <th />}</tr></thead>
                  <tbody>{plan.packs.filter((p) => p.missing > 0).map((p) => (
                    <tr key={p.id}><td><b>{p.sku}</b><span className="sub">{p.name}</span></td><td className="num">{p.needed}</td><td className="num">{p.free}</td>
                      <td className="num"><b>{p.missing}</b></td>
                      {exec && <td className="nowrap"><PackDialog {...packProps} qty={Math.min(p.missing, plan.freeFigures) || p.missing} label="Embalar" triggerClass="btn btn-ghost btn-sm" /></td>}</tr>))}</tbody>
                </table></div>
              )}
              {toBuy.length > 0 && can(t, "purchasing.manage") && <p style={{ marginTop: 12 }}><Link className="btn btn-ghost btn-sm" href="/app/compras/nova">Lançar compra</Link></p>}
            </>
          )}
        </section>

        <section className="card" style={{ marginTop: 0 }}>
          <div className="card-head"><h2>Estoque de figuras</h2><span className="muted small">livre para embalar</span></div>
          {plan.figureStock.length === 0 ? <p className="muted">Nenhuma figura no catálogo.</p> : (
            <ul className="fig-grid">{plan.figureStock.map((f) => (
              <li key={f.id} className={f.free === 0 ? "zero" : f.free < 5 ? "low" : ""} title={f.hasProfile ? f.name : `${f.name} · sem ficha técnica`}>
                <span>{f.name.replace(/^Guardião \d+ · /, "")}{!f.hasProfile && <i aria-label="sem ficha técnica">•</i>}</span><b>{f.free}</b>
              </li>))}</ul>
          )}
          <p className="muted small" style={{ marginTop: 10 }}>Total {plan.freeFigures} figura(s) nas unidades próprias. Imprima primeiro as mais baixas: a caixa surpresa fica equilibrada.
            {plan.figureStock.some((f) => !f.hasProfile) && <> • = sem ficha técnica.</>}</p>
        </section>
      </div>

      <section className="card" style={{ marginTop: 16 }}>
        <div className="card-head"><h2>Bandejas</h2><span className="muted small">últimas 30</span></div>
        {ov.prints.length === 0 ? <p className="muted">Nenhuma bandeja apontada ainda.</p> : (
          <div className="table-wrap"><table className="job-table">
            <thead><tr><th>#</th><th>Data</th><th>Peça</th><th>Boas</th><th>Horas · gramas</th><th className="num">Custo</th><th className="num">Por peça boa</th>{planP && <th />}</tr></thead>
            <tbody>{ov.prints.map(({ j, sku, name, printer, filaments }) => (
              <tr key={j.id} className={j.status === "cancelado" ? "archived" : undefined}>
                <td className="muted">{j.number}</td><td className="nowrap">{ddmm(j.printedOn)}</td>
                <td>{j.purpose === "teste" ? <><span className="badge warn">teste</span> {j.testLabel}{j.notes && <span className="sub">{j.notes}</span>}</> : <b>{name ?? sku}</b>}
                  <span className="sub">{[sku, printer].filter(Boolean).join(" · ")}</span>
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
