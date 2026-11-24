import Link from "next/link";
import { createOrderAction } from "@/app/actions/sales";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { orderFormOptions } from "@/server/modules/sales/orders";
import { requireTenant } from "@/server/web/session";
import { OrderForm } from "../order-form";

export const metadata = { title: "Novo pedido" };

export default async function Page() {
  const t = await requireTenant();
  if (!can(t, "sales.manage")) return <NoAccess />;
  const opt = await orderFormOptions(t);
  return (
    <>
      <div className="crumbs"><Link href="/app/pedidos">Pedidos</Link> / Novo</div>
      <div className="page-head"><div><h1>Novo pedido</h1><p>Preços vêm do catálogo. O pedido nasce aguardando pagamento.</p></div></div>
      {opt.units.length === 0 ? <div className="empty"><h3>Cadastre uma unidade primeiro</h3><p>Em Empresas e unidades.</p></div> : (
        <OrderForm action={createOrderAction} items={opt.items} units={opt.units} lots={opt.lots}
          initial={{ kind: opt.lots.length ? "pre_venda" : "pronta_entrega", channel: "manual", lotId: opt.lots[0]?.id ?? null, unitId: opt.units[0].id,
            customerName: "", customerEmail: "", customerPhone: "", customerDoc: "", address: {}, lines: [],
            discount: "", shipping: "", externalRef: "", notes: "" }} />
      )}
    </>
  );
}

