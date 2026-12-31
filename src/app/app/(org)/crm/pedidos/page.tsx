import { redirect } from "next/navigation";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { myOrders, vendorOrderForm } from "@/server/modules/crm/crm";
import { requireTenant } from "@/server/web/session";
import { VendorOrderForm } from "../order-form";
import { CrmTabs } from "../tabs";

export const metadata = { title: "CRM · Meus pedidos" };
const br = (d: string) => d.split("-").reverse().join("/");
const brl = (v: string) => Number(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const TONE: Record<string, string> = { aberto: "warn", pago: "info", em_producao: "info", pronto: "info", enviado: "ok", entregue: "ok", cancelado: "danger" };

/** Vendedor: tira pedido para os clientes dele e acompanha os pedidos da carteira. Quem vê a equipe usa Pedidos. */
export default async function Page({ searchParams }: { searchParams: Promise<{ cliente?: string }> }) {
  const t = await requireTenant();
  if (!can(t, "crm.read")) return <NoAccess />;
  if (can(t, "crm.team")) redirect("/app/pedidos");
  const manage = can(t, "crm.manage");
  const [list, form] = await Promise.all([myOrders(t), manage ? vendorOrderForm(t) : Promise.resolve(null)]);
  const { cliente } = await searchParams;
  return (
    <>
      <div className="page-head">
        <div><h1>Meus pedidos</h1><p>Tire o pedido aqui: o preço vem da tabela do cliente e o escritório confere e confirma. Abaixo, os pedidos da sua carteira.</p></div>
      </div>
      <CrmTabs on="pedidos" team={false} />
      {"noSeller" in list && list.noSeller && <div className="alert warn" role="status">Seu usuário ainda não está ligado a um cadastro de vendedor. Peça ao escritório para ligar você em Comercial → Vendedores.</div>}
      <div className="grid grid-2" style={{ alignItems: "start", marginTop: 14 }}>
        {form && !form.noSeller && (
          <section className="card"><div className="card-head"><h2>Tirar pedido</h2></div>
            <VendorOrderForm customers={form.customers} items={form.items} initialCustomer={cliente} /></section>
        )}
        <section className="card">
          <div className="card-head"><h2>Pedidos da carteira</h2><span className="muted small">{list.orders.length} pedido(s)</span></div>
          {list.orders.length === 0 ? <div className="empty"><h3>Nenhum pedido ainda</h3><p className="muted">Os pedidos que você tirar e os dos seus clientes aparecem aqui.</p></div> : (
            <ul className="crm-list">
              {list.orders.map((o) => (
                <li key={o.id} className="crm-item">
                  <details>
                    <summary><b>P{String(o.number).padStart(5, "0")} · {o.customer}</b>{" "}
                      <span className={`badge ${TONE[o.status] ?? ""}`}>{o.statusLabel}</span>
                      <div className="muted small">{br(o.day)} · {brl(o.total)}</div></summary>
                    <ul className="small" style={{ margin: "8px 0 0", paddingLeft: 18 }}>
                      {o.lines.map((l, i) => <li key={i}>{l.q} × {l.d} · {brl(l.t)}</li>)}
                    </ul>
                  </details>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </>
  );
}
