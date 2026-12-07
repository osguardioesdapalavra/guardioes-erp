import Link from "next/link";
import { notFound } from "next/navigation";
import { updateOrderAction } from "@/app/actions/sales";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { isDomainError } from "@/server/lib/errors";
import { getOrder, orderFormOptions } from "@/server/modules/sales/orders";
import { customerOptions } from "@/server/modules/customers/customers";
import { listSellers } from "@/server/modules/commercial/commercial";
import { formatOrderNumber } from "@/server/modules/sales/format";
import { requireTenant } from "@/server/web/session";
import { OrderForm } from "../../order-form";

export const metadata = { title: "Editar pedido" };

const dec = (v: string) => (Number(v) ? v.replace(".", ",") : "");

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const t = await requireTenant();
  if (!can(t, "sales.manage")) return <NoAccess />;
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const d = await getOrder(t, id).catch((e) => { if (isDomainError(e) && e.code === "not_found") notFound(); throw e; });
  const o = d.order;
  const [opt, custs, sl] = await Promise.all([orderFormOptions(t), customerOptions(t), listSellers(t)]);
  return (
    <>
      <div className="crumbs"><Link href="/app/pedidos">Pedidos</Link> / <Link href={`/app/pedidos/${o.id}`}>{formatOrderNumber(o.number)}</Link> / Editar</div>
      <div className="page-head"><div><h1>Editar {formatOrderNumber(o.number)}</h1></div></div>
      {o.status !== "aberto" ? <div className="alert warn">Só dá para editar pedido aguardando pagamento.</div> : (
        <OrderForm action={updateOrderAction} items={opt.items} units={opt.units} lots={opt.lots} tables={opt.tables} customers={custs} sellers={sl.map((x) => ({ id: x.s.id, name: x.s.name, kind: x.s.kind }))} editing
          initial={{ id: o.id, kind: o.kind, modality: o.modality, customerId: o.customerId, sellerId: o.sellerId,
            priceTableId: ((o.priceDetail as { tabelaPreco?: { id?: string } } | null)?.tabelaPreco?.id) ?? null, channel: o.channel, lotId: o.lotId, unitId: o.unitId,
            customerName: o.customerName, customerEmail: o.customerEmail ?? "", customerPhone: o.customerPhone ?? "", customerDoc: o.customerDoc ?? "",
            address: o.shippingAddress as Record<string, string>, lines: d.lines.map((l) => ({ itemId: l.line.itemId, qty: l.line.qty, unitPrice: l.line.unitPrice, bonus: l.line.bonus })),
            discount: dec(o.discount), shipping: dec(o.shipping), externalRef: o.externalRef ?? "", notes: o.notes ?? "" }} />
      )}
    </>
  );
}
