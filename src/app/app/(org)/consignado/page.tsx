import Link from "next/link";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { formatBRL, parseMoney } from "@/server/lib/money";
import { listPoints, SETTLE_RULES } from "@/server/modules/consignment/consignment";
import { requireTenant } from "@/server/web/session";

export const metadata = { title: "Consignado" };
const br = (d: string | null) => (d ? d.split("-").reverse().join("/") : "nunca");

export default async function Page() {
  const t = await requireTenant();
  if (!can(t, "sales.read")) return <NoAccess />;
  const rows = await listPoints(t);
  const sum = (f: (r: (typeof rows)[number]) => bigint) => rows.reduce((s, r) => s + f(r), 0n);
  return (
    <>
      <div className="page-head"><div><h1>Consignado</h1>
        <p>Pontos de venda que ficam com pacotes e acertam depois. Na visita você conta o que sobrou: o resto vira venda e a receber.</p></div>
        {can(t, "sales.manage") && <Link className="btn btn-accent" href="/app/consignado/novo">Novo ponto</Link>}</div>
      <div className="grid grid-4" style={{ marginBottom: 16 }}>
        <div className="stat"><div className="label">Pontos ativos</div><div className="value">{rows.length}</div></div>
        <div className="stat"><div className="label">Pacotes nos pontos</div><div className="value">{rows.reduce((s, r) => s + r.qty, 0)}</div>
          <div className="hint">{formatBRL(sum((r) => r.atPrice))} pelo preço negociado</div></div>
        <div className="stat"><div className="label">A receber dos pontos</div><div className="value">{formatBRL(sum((r) => r.open))}</div></div>
        <div className="stat"><div className="label">Vencido</div><div className="value">{formatBRL(sum((r) => r.late))}</div></div>
      </div>
      <section className="card">
        {rows.length === 0 ? (
          <div className="empty"><h3>Nenhum ponto ainda</h3><p>Cadastre a igreja, livraria ou loja que vai ficar com seus pacotes.</p></div>
        ) : (
          <div className="table-wrap"><table>
            <thead><tr><th>Ponto</th><th>No ponto</th><th>Preço</th><th>Acerto</th><th>Último acerto</th><th>A receber</th><th>Vendido no mês</th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.p.id}>
                <td><Link href={`/app/consignado/${r.p.id}`}><b>{r.p.name}</b></Link><div className="muted small">{[r.p.contactName, r.p.city].filter(Boolean).join(" · ")}</div></td>
                <td>{r.qty} un</td>
                <td className="money">{formatBRL(parseMoney(r.p.unitPrice))}</td>
                <td>{SETTLE_RULES[r.p.settleRule as keyof typeof SETTLE_RULES]}<div className="muted small">{r.p.paymentDays ? `paga em ${r.p.paymentDays} dias` : "paga na hora"}</div></td>
                <td>{br(r.lastSettledOn)}</td>
                <td className="money">{formatBRL(r.open)}{r.late > 0n && <div className="small" style={{ color: "var(--danger)" }}>{formatBRL(r.late)} vencido</div>}</td>
                <td className="money">{formatBRL(r.month)}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </section>
    </>
  );
}

