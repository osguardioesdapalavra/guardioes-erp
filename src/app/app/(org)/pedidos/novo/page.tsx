import Link from "next/link";
import { createOrderAction } from "@/app/actions/sales";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { orderFormOptions } from "@/server/modules/sales/orders";
import { customerOptions } from "@/server/modules/customers/customers";
import { listSellers } from "@/server/modules/commercial/commercial";
import type { OrderModality } from "@/server/modules/sales/format";
import { requireTenant } from "@/server/web/session";
import { OrderForm } from "../order-form";

export const metadata = { title: "Novo pedido" };

export default async function Page({ searchParams }: { searchParams: Promise<{ modalidade?: string; cliente?: string }> }) {
  const t = await requireTenant();
  if (!can(t, "sales.manage")) return <NoAccess />;
  const sp = await searchParams;
  const [opt, custs, sl] = await Promise.all([orderFormOptions(t), customerOptions(t), listSellers(t)]);
  const modality = (["venda", "faturada", "consignacao", "cortesia"].includes(sp.modalidade ?? "") ? sp.modalidade : "venda") as OrderModality;
  const c = custs.find((x) => x.id === sp.cliente);
  return (
    <>
      <div className="crumbs"><Link href="/app/pedidos">Pedidos</Link> / Novo</div>
      <div className="page-head"><div><h1>Novo pedido</h1><p>Escolha o tipo, o cliente e os itens. O preço vem da tabela do cliente (Varejo = catálogo).</p></div></div>
      {opt.units.length === 0 ? <div className="empty"><h3>Cadastre uma unidade primeiro</h3><p>Em Empresas e unidades.</p></div> : (
        <OrderForm action={createOrderAction} items={opt.items} units={opt.units} lots={opt.lots} tables={opt.tables} customers={custs} sellers={sl.map((x) => ({ id: x.s.id, name: x.s.name, kind: x.s.kind }))}
          initial={{ kind: modality === "venda" && opt.lots.length ? "pre_venda" : "pronta_entrega", channel: modality === "faturada" ? "revenda" : modality === "consignacao" ? "ponto_venda" : "manual",
            lotId: opt.lots[0]?.id ?? null, unitId: opt.units[0].id, modality, customerId: c?.id ?? null, priceTableId: c?.priceTableId ?? null, sellerId: c?.sellerId ?? null,
            customerName: c?.name ?? "", customerEmail: c?.email ?? "", customerPhone: c?.phone ?? c?.whatsapp ?? "", customerDoc: c?.doc ?? "",
            address: c ? { cep: c.cep ?? "", logradouro: c.street ?? "", numero: c.number ?? "", complemento: c.complement ?? "", bairro: c.district ?? "",
              cidade: c.city ?? "", uf: c.uf ?? "" } : {}, lines: [],
            discount: "", shipping: "", externalRef: "", notes: "" }} />
      )}
    </>
  );
}
