import { awaitingInvoice, awaitingShipment, statusLabel, statusTone, type OrderModality, type OrderStatus } from "@/server/modules/sales/format";

/** Situação do pedido com a cor certa e o alerta "não enviado" quando já está pago e ainda não saiu. */
export function StatusBadge({ status, modality, invoicedOn, priceDetail }: { status: OrderStatus; modality: OrderModality; invoicedOn?: string | null; priceDetail?: unknown }) {
  const portal = (priceDetail as { portal?: { status?: string } } | null | undefined)?.portal?.status;
  if (status === "aberto" && portal === "aguardando") return <span className="status-cell"><span className="badge warn">Aguardando confirmação</span><span className="muted small">portal</span></span>;
  if (status === "cancelado" && portal === "convertido") return <span className="status-cell"><span className="badge info">Virou remessa</span></span>;
  return (
    <span className="status-cell">
      <span className={`badge ${statusTone(status, modality)}`}>{statusLabel(status, modality)}</span>
      {awaitingInvoice(status, modality, invoicedOn) && <span className="not-shipped">não faturado</span>}
      {awaitingShipment(status, modality) && <span className="not-shipped">não enviado</span>}
    </span>
  );
}
