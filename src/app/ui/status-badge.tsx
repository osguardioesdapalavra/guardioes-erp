import { awaitingInvoice, awaitingShipment, statusLabel, statusTone, type OrderModality, type OrderStatus } from "@/server/modules/sales/format";

/** Situação do pedido com a cor certa e o alerta "não enviado" quando já está pago e ainda não saiu. */
export function StatusBadge({ status, modality, invoicedOn }: { status: OrderStatus; modality: OrderModality; invoicedOn?: string | null }) {
  return (
    <span className="status-cell">
      <span className={`badge ${statusTone(status, modality)}`}>{statusLabel(status, modality)}</span>
      {awaitingInvoice(status, modality, invoicedOn) && <span className="not-shipped">não faturado</span>}
      {awaitingShipment(status, modality) && <span className="not-shipped">não enviado</span>}
    </span>
  );
}
