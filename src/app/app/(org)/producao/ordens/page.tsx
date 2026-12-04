import Link from "next/link";
import { createOpAction } from "@/app/actions/production";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { formatOp, listProductionOrders } from "@/server/modules/production/op";
import { productionPlan } from "@/server/modules/production/plan";
import { productionFormOptions } from "@/server/modules/production/production";
import { requireTenant } from "@/server/web/session";
import { OpDialog } from "../forms";
import { OpTable } from "../op-table";
import { ProdTabs } from "../tabs";

export const metadata = { title: "Produção · Plano e OPs" };
const num = (v: string | number, d = 1) => Number(v).toLocaleString("pt-BR", { maximumFractionDigits: d });
const kg = (g: number) => (g >= 1000 ? `${num(g / 1000, 2)} kg` : `${num(g, 0)} g`);

const withProfileOf = (opt: { profiles: { itemId: string }[] }) => new Set(opt.profiles.map((p) => p.itemId));

/** Plano (o que os pedidos pagos pedem e ainda não está em OP) e as OPs. No dia a dia a OP nasce sozinha ao iniciar a bandeja na Esteira. */
export default async function Page({ searchParams }: { searchParams: Promise<{ todas?: string }> }) {
  const t = await requireTenant();
  if (!can(t, "production.read")) return <NoAccess />;
  const all = (await searchParams).todas === "1";
  const [rows, opt, plan] = await Promise.all([listProductionOrders(t, { open: !all, limit: 200 }), productionFormOptions(t), productionPlan(t)]);
  const planP = can(t, "production.plan");
  const opItems = opt.printable.map((i) => ({ id: i.id, name: i.name, hasProfile: withProfileOf(opt).has(i.id) }));
  const withProfile = new Set(opt.profiles.map((p) => p.itemId));
  return (
    <>
      <div className="page-head">
        <div><h1>Produção 3D</h1><p>Para planejar à frente: o que os pedidos pedem e as ordens de produção. No dia a dia não precisa emitir OP: ela nasce sozinha ao iniciar a bandeja na Esteira.</p></div>
        {can(t, "production.plan") && <OpDialog action={createOpAction} printers={opt.printers} label="Nova OP" triggerClass="btn btn-primary"
          items={opt.printable.map((i) => ({ id: i.id, name: i.name, hasProfile: withProfile.has(i.id) }))} />}
      </div>
      <ProdTabs on="ordens" />
      <section className="card">
        <div className="card-head"><h2>Plano: o que os pedidos pedem</h2><span className="muted small">{plan.orders} pedido(s) pago(s) da pré-venda</span></div>
        {plan.print.length === 0 ? <p className="muted">Nada a imprimir para pedidos: o estoque e as OPs abertas cobrem. Para equilibrar o estoque, use a sugestão da Esteira.</p> : (
          <>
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
          </>
        )}
      </section>
      <section className="card">
        <div className="card-head"><h2>{all ? "Todas as OPs" : "OPs abertas"}</h2>
          <nav className="seg" aria-label="Filtro"><Link className={!all ? "on" : ""} href="/app/producao/ordens">Abertas</Link><Link className={all ? "on" : ""} href="/app/producao/ordens?todas=1">Todas</Link></nav></div>
        {rows.length === 0 ? <p className="muted">{all ? "Nenhuma OP emitida ainda." : "Nenhuma OP aberta."} O plano do PCP sugere o que emitir.</p> : <OpTable rows={rows} />}
      </section>
    </>
  );
}
