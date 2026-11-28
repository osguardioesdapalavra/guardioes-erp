import Link from "next/link";
import { createOpAction, recordPackAction } from "@/app/actions/production";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { ddmm } from "@/server/lib/dates";
import { formatOp, listProductionOrders } from "@/server/modules/production/op";
import { getParams, productionFormOptions } from "@/server/modules/production/production";
import { productionPlan } from "@/server/modules/production/plan";
import { requireTenant } from "@/server/web/session";
import { OpDialog, PackDialog } from "./forms";
import { OpTable } from "./op-table";
import { ProdTabs } from "./tabs";

export const metadata = { title: "Produção · PCP" };
const num = (v: string | number, d = 1) => Number(v).toLocaleString("pt-BR", { maximumFractionDigits: d });
const kg = (g: number) => (g >= 1000 ? `${num(g / 1000, 2)} kg` : `${num(g, 0)} g`);

/** PCP: o que os pedidos pedem, o que já está em OP, o que emitir. */
export default async function Page() {
  const t = await requireTenant();
  if (!can(t, "production.read")) return <NoAccess />;
  const [opt, params, plan, openOps] = await Promise.all([productionFormOptions(t), getParams(t), productionPlan(t), listProductionOrders(t, { open: true })]);
  const exec = can(t, "production.execute"), planP = can(t, "production.plan");
  const packProps = { action: recordPackAction, packs: opt.packs, figures: opt.figures, units: opt.units, today: plan.today, laborSet: Number(params.laborHourCost) > 0 };
  const withProfile = new Set(opt.profiles.map((p) => p.itemId));
  const opItems = opt.printable.filter((i) => plan.figureStock.some((f) => f.id === i.id) || withProfile.has(i.id))
    .map((i) => ({ id: i.id, name: i.name, hasProfile: withProfile.has(i.id) }));
  const tot = plan.totals;
  const toBuy = [...plan.materials.filter((x) => x.missing > 0).map((x) => ({ name: x.name, txt: `${num(x.missing, 0)} ${x.unit}` })),
    ...plan.filament.filter((x) => x.missing > 0).map((x) => ({ name: x.name, txt: kg(x.missing) }))];
  const queueHours = openOps.reduce((a, { op, done }) => a + Math.ceil(Math.max(0, op.qtyPlanned - done.good) / Math.max(1, op.snapshot.usualGood ?? op.unitsPerTray)) * Number(op.snapshot.trayHours), 0);
  return (
    <>
      <div className="page-head">
        <div><h1>Produção 3D</h1><p>PCP: o que os pedidos pedem, o que já está em ordem de produção e o que falta emitir.</p></div>
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          {planP && <OpDialog action={createOpAction} items={opItems} printers={opt.printers} label="Nova OP" triggerClass="btn btn-primary" dueOn={plan.deadline?.on} />}
          {exec && opt.packs.length > 0 && <PackDialog {...packProps} />}
        </div>
      </div>
      <ProdTabs on="pcp" />

      <section className="tiles cols-4" aria-label="Resumo do PCP">
        <div className={`tile ${plan.orders ? "warn" : ""}`}><div className="label">Pedidos esperando</div><div className="value">{plan.orders}</div><div className="hint">pagos da pré-venda</div></div>
        <Link href="/app/producao/ordens" className="tile" style={{ textDecoration: "none" }}><div className="label">OPs abertas</div><div className="value">{openOps.length}</div>
          <div className="hint">{openOps.reduce((a, { op, done }) => a + Math.max(0, op.trays - done.trays), 0)} bandeja(s) na fila</div></Link>
        <div className="tile"><div className="label">Fila de máquina</div><div className="value sm">{num(queueHours)} h</div>
          <div className="hint">{plan.printers ? `≈ ${Math.ceil(queueHours / (plan.printers * plan.hoursPerDay))} dia(s) a ${plan.hoursPerDay} h/dia` : "sem impressora"}</div></div>
        <div className={`tile ${plan.late ? "danger" : plan.deadline ? "ok" : ""}`}><div className="label">Próximo envio</div>
          <div className="value sm">{plan.deadline ? ddmm(plan.deadline.on) : "—"}</div><div className="hint">{plan.deadline ? `${plan.deadline.lot} · ${plan.deadline.days} dia(s)` : "defina a data no lote"}</div></div>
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
                <li className={tot.newTrays ? "todo" : tot.figuresToPrint ? "warn" : "done"}><b>Imprimir</b>
                  <span>{tot.figuresToPrint ? `${tot.figuresToPrint} figura(s) · ${tot.trays} bandeja(s) · ${num(tot.hours)} h · ${kg(tot.grams)}${tot.newTrays ? ` · ${tot.newTrays} sem OP` : " · tudo em OP"}` : "nada: as figuras em estoque bastam"}</span></li>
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
                  <thead><tr><th>Imprimir</th><th className="num">Em estoque</th><th className="num">Faltam</th><th className="num">Em OP</th><th className="num">Bandejas novas</th><th>Tempo · filamentos</th><th>OP</th></tr></thead>
                  <tbody>{plan.print.map((p) => (
                    <tr key={p.id}>
                      <td><b>{p.name}</b><span className="sub">{p.sku}</span></td>
                      <td className="num">{p.free}</td><td className="num"><b>{p.qty}</b></td><td className="num">{p.covered || "—"}</td>
                      <td className="num">{p.trays ?? "—"}{p.perTray && <span className="sub">{p.perTray} boas/bandeja</span>}</td>
                      <td>{p.hours !== null ? `${num(p.hours)} h · ${kg(p.grams ?? 0)}` : <span className="muted">sem ficha</span>}
                        {p.colors.map((c) => <span key={c.slot} className="sub">{c.slot}. {c.name}{c.color ? ` (${c.color})` : ""}: {kg(c.grams)}</span>)}</td>
                      <td className="nowrap">
                        {p.ops.map((o) => <Link key={o.id} className="op-chip" href={`/app/producao/op/${o.id}`}>{formatOp(o.number)}</Link>)}
                        {planP && p.trays !== null && p.trays > 0 && <OpDialog action={createOpAction} items={opItems} printers={opt.printers} itemId={p.id} pieces={p.toOp}
                          dueOn={plan.deadline?.on} label="Gerar OP" triggerClass="btn btn-primary btn-sm" />}
                      </td>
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
        <div className="card-head"><h2>Ordens de produção abertas</h2><Link className="muted small" href="/app/producao/ordens">Ver todas</Link></div>
        {openOps.length === 0 ? <p className="muted">Nenhuma OP aberta. Use “Gerar OP” no plano ou “Nova OP”.</p> : <OpTable rows={openOps} />}
      </section>
    </>
  );
}

