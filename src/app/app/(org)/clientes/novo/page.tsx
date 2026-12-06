import Link from "next/link";
import { createCustomerAction } from "@/app/actions/customers";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { customerSegments } from "@/server/modules/customers/customers";
import { listPriceTables } from "@/server/modules/sales/pricing";
import { requireTenant } from "@/server/web/session";
import { CustomerForm } from "../customer-form";
import { listSellers } from "@/server/modules/commercial/commercial";

export const metadata = { title: "Novo cliente" };

export default async function Page() {
  const t = await requireTenant();
  if (!can(t, "sales.manage")) return <NoAccess />;
  const [tables, segments] = await Promise.all([listPriceTables(t), customerSegments(t)]);
  return (
    <>
      <div className="crumbs"><Link href="/app/clientes">Clientes</Link> / Novo</div>
      <div className="page-head"><div><h1>Novo cliente</h1><p>Pessoa física ou empresa. O CEP preenche o endereço (e o código IBGE da nota).</p></div></div>
      <CustomerForm sellers={(await listSellers(t)).map((x) => ({ id: x.s.id, name: x.s.name }))} action={createCustomerAction} tables={tables} segments={segments}
        initial={{ person: "pf", name: "", tradeName: "", doc: "", ie: "", ieStatus: "nao_contribuinte", segment: "", contactName: "", phone: "", whatsapp: "", email: "",
          cep: "", street: "", number: "", complement: "", district: "", city: "", uf: "", ibge: "", priceTableId: "", defaultModality: "venda",
          paymentDays: "0", settleRule: "mensal", consignPrice: "", suggestedPrice: "", notes: "" }} />
    </>
  );
}
