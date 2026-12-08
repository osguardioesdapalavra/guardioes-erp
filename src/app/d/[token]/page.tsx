import { notFound } from "next/navigation";
import { OrderDocument } from "@/app/ui/order-document";
import { PrintButton } from "@/app/ui/print-button";
import { publicDocument } from "@/server/modules/sales/documents";
import { AcceptForm } from "./accept-form";

export const metadata = { title: "Documento", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const d = await publicDocument(token);
  if (!d) notFound();
  const when = d.acceptedAt ? new Date(d.acceptedAt).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" }) : null;
  return (
    <main className="doc-page">
      <div className="doc-toolbar no-print">
        <span className="doc-muted">{d.data.emitter.tradeName || d.data.emitter.name}</span>
        <PrintButton label="Baixar PDF / imprimir" />
      </div>
      {d.canceledAt && <div className="alert error"><b>Este pedido foi cancelado</b> em {new Date(d.canceledAt).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}. Este documento não vale mais.</div>}
      {d.superseded && !d.canceledAt && <div className="alert warn no-print">Este documento foi substituído por uma versão mais nova. Peça o link atualizado.</div>}
      <OrderDocument d={d.data} />
      <section className="doc-sign">
        {when ? (
          <div className="doc-accepted">
            <b>✓ De acordo</b> · {d.acceptedName}{d.acceptedDoc ? ` (${d.acceptedDoc})` : ""} · {when}
            <div className="doc-muted">Aceite eletrônico registrado com data, hora e IP.</div>
          </div>
        ) : d.superseded || d.canceledAt ? null : (
          <AcceptForm token={token} kind={d.kind} />
        )}
        <div className="doc-sign-lines print-only">
          <div>____________________________________<br />{d.data.emitter.tradeName || d.data.emitter.name}</div>
          <div>____________________________________<br />{d.data.customer.name}</div>
        </div>
      </section>
    </main>
  );
}
