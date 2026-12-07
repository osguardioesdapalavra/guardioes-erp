import Link from "next/link";
import { Modal } from "@/app/ui/modal";
import { can } from "@/server/modules/access/context";
import { documentDefaults, DOC_TITLE, orderDocumentsList, type DocKind } from "@/server/modules/sales/documents";
import { requireTenant } from "@/server/web/session";
import { CopyLink, GenerateForm, ResendForm } from "./documents-client";

const when = (d: Date | null) => (d ? new Date(d).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : null);
const HELP: Record<DocKind, string> = {
  pedido: "Oficializa a venda antes da nota: itens, valores, pagamento e entrega. O cliente confirma pelo link.",
  termo: "Contrato da consignação (uma vez por cliente): preço, acerto, pagamento e responsabilidades.",
  romaneio: "Lista do que ficou com o cliente nesta entrega. Ele confere e confirma o recebimento.",
  acerto: "Resultado do acerto: o que estava, sobrou, vendeu, voltou e foi reposto, com o valor a pagar.",
};

/** Documentos do pedido: gerar, enviar e acompanhar o aceite do cliente. */
export async function DocumentsPanel({ orderId, modality, email, phone }: { orderId: string; modality: string; email?: string | null; phone?: string | null }) {
  const t = await requireTenant();
  const manage = can(t, "sales.manage");
  const { docs, settlements } = await orderDocumentsList(t, orderId);
  const kinds: DocKind[] = modality === "consignacao" ? ["termo", "romaneio", ...(settlements.length ? ["acerto" as const] : [])] : ["pedido"];
  const terms = kinds.includes("pedido") && manage ? await documentDefaults(t, orderId) : undefined;
  return (
    <section className="card" style={{ marginTop: 16 }}>
      <div className="card-head"><h2>Documentos para o cliente</h2><span className="muted small">o cliente abre o link, baixa em PDF e confirma</span></div>
      <div className="doc-list">
        {kinds.map((k) => {
          const mine = docs.filter((d) => d.kind === k);
          return (
            <div key={k} className="doc-item">
              <div className="doc-item-head">
                <div><b>{DOC_TITLE[k]}</b><div className="muted small">{HELP[k]}</div></div>
                {manage && (
                  <Modal trigger={mine.length ? "Gerar de novo" : `Gerar e enviar`} triggerClass={mine.length ? "btn btn-ghost btn-sm" : "btn btn-sm btn-accent"} title={DOC_TITLE[k]} size="md">
                    {k === "acerto" && <p className="muted small">Do acerto de {settlements[0].settledOn.split("-").reverse().join("/")} (o mais recente).</p>}
                    {mine.length > 0 && <p className="muted small">O link anterior deixa de valer e o cliente precisará confirmar de novo.</p>}
                    <GenerateForm orderId={orderId} kind={k} settlementId={k === "acerto" ? settlements[0].id : undefined} email={email} phone={phone}
                      terms={k === "pedido" ? terms : undefined} label={email ? "Gerar e enviar" : "Gerar link"} />
                  </Modal>
                )}
              </div>
              {mine.map((d) => (
                <div key={d.id} className="doc-status">
                  <span className={`badge ${d.acceptedAt ? "ok" : d.viewedAt ? "warn" : ""}`}>
                    {d.acceptedAt ? `Aceito por ${d.acceptedName} em ${when(d.acceptedAt)}` : d.viewedAt ? `Visto em ${when(d.viewedAt)}, aguardando aceite` : d.sentAt ? `Enviado em ${when(d.sentAt)}` : "Gerado, ainda não enviado"}
                  </span>
                  {d.sentTo && <span className="muted small">para {d.sentTo}</span>}
                  <span style={{ flex: 1 }} />
                  <Link className="btn btn-ghost btn-sm" href={`/app/pedidos/${orderId}/documento/${d.id}`}>Ver / imprimir</Link>
                  <CopyLink url={d.url} />
                  {manage && !d.acceptedAt && (
                    <Modal trigger="Reenviar" title={`Reenviar ${d.title.toLowerCase()}`}>
                      <ResendForm documentId={d.id} orderId={orderId} email={email} phone={phone} />
                    </Modal>
                  )}
                </div>
              ))}
            </div>
          );
        })}
      </div>
    </section>
  );
}
