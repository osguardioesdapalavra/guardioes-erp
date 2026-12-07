import Link from "next/link";
import { notFound } from "next/navigation";
import { NoAccess } from "@/app/ui/no-access";
import { OrderDocument } from "@/app/ui/order-document";
import { PrintButton } from "@/app/ui/print-button";
import { can } from "@/server/modules/access/context";
import { isDomainError } from "@/server/lib/errors";
import { documentForStaff } from "@/server/modules/sales/documents";
import { requireTenant } from "@/server/web/session";

export const metadata = { title: "Documento do pedido" };

export default async function Page({ params }: { params: Promise<{ id: string; docId: string }> }) {
  const t = await requireTenant();
  if (!can(t, "sales.read")) return <NoAccess />;
  const { id, docId } = await params;
  const doc = await documentForStaff(t, docId).catch((e) => { if (isDomainError(e)) notFound(); throw e; });
  if (doc.orderId !== id) notFound();
  return (
    <>
      <div className="page-head no-print">
        <div><p className="crumbs"><Link href={`/app/pedidos/${id}`}>Pedido {doc.data.number}</Link></p><h1>{doc.data.title}</h1>
          <p>{doc.acceptedAt ? `Aceito por ${doc.acceptedName}${doc.acceptedDoc ? ` (${doc.acceptedDoc})` : ""} em ${new Date(doc.acceptedAt).toLocaleString("pt-BR", { timeZone: t.timezone })}${doc.acceptedIp ? ` · IP ${doc.acceptedIp}` : ""}.` : "Ainda sem aceite do cliente."}</p></div>
        <PrintButton label="Imprimir / PDF" />
      </div>
      <div className="doc-page staff">
        <OrderDocument d={doc.data} />
        <div className="doc-sign-lines print-only">
          <div>____________________________________<br />{doc.data.emitter.tradeName || doc.data.emitter.name}</div>
          <div>____________________________________<br />{doc.data.customer.name}{doc.acceptedAt ? ` · aceite eletrônico em ${new Date(doc.acceptedAt).toLocaleDateString("pt-BR")}` : ""}</div>
        </div>
      </div>
    </>
  );
}
