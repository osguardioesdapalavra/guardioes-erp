import Link from "next/link";
import { ddmm } from "@/server/lib/dates";
import { formatOp, OP_STATUS, type listProductionOrders } from "@/server/modules/production/op";

export function OpTable({ rows }: { rows: Awaited<ReturnType<typeof listProductionOrders>> }) {
  return (
    <div className="table-wrap"><table>
      <thead><tr><th>OP</th><th>Peça</th><th>Bandejas</th><th>Peças boas</th><th>Prazo</th><th>Situação</th></tr></thead>
      <tbody>{rows.map(({ op, done }) => (
        <tr key={op.id}>
          <td><Link href={`/app/producao/op/${op.id}`}><b>{formatOp(op.number)}</b></Link></td>
          <td>{op.snapshot.itemName}<span className="sub">{op.snapshot.colors.length} cor(es) · {op.snapshot.printerName ?? "impressora da ficha"}</span></td>
          <td>{done.trays} de {op.trays}<progress value={done.trays} max={op.trays} style={{ width: "100%", height: 6 }} aria-label="andamento" /></td>
          <td>{done.good} de {op.qtyPlanned}</td>
          <td>{op.dueOn ? ddmm(op.dueOn) : "—"}</td>
          <td><span className={`badge ${op.status === "concluida" ? "ok" : op.status === "cancelada" ? "danger" : op.status === "em_producao" ? "warn" : "info"}`}>{OP_STATUS[op.status]}</span></td>
        </tr>))}</tbody>
    </table></div>
  );
}
