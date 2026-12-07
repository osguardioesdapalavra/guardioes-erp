import { awaitingShipment, statusLabel, statusTone, type OrderModality, type OrderStatus } from "@/server/modules/sales/format";

/** Situação do pedido com a cor certa e o alerta "não enviado" quando já está pago e ainda não saiu. */
export function StatusBadge({ status, modality }: { status: OrderStatus; modality: OrderModality }) {
  return (
    <span className="status-cell">
      <span className={`badge ${statusTone(status, modality)}`}>{statusLabel(status, modality)}</span>
      {awaitingShipment(status, modality) && <span className="not-shipped">não enviado</span>}
    </span>
  );
}
