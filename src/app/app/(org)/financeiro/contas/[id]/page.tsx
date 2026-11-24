import Link from "next/link";
import { notFound } from "next/navigation";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { formatBRL } from "@/server/lib/money";
import { DomainError } from "@/server/lib/errors";
import { accountBalances, accountStatement } from "@/server/modules/finance/finance";
import { requireTenant } from "@/server/web/session";
import { TransferDialog } from "../../entry-forms";

export const metadata = { title: "Extrato" };

const shiftMonth = (m: string, n: number) => {
  const [y, mo] = m.split("-").map(Number);
  const d = new Date(Date.UTC(y, mo - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};
const br = (d: string) => d.split("-").reverse().join("/");

export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ m?: string }> }) {
  const t = await requireTenant();
  if (!can(t, "finance.read")) return <NoAccess />;
  const { id } = await params;
  const { m } = await searchParams;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  let s;
  try { s = await accountStatement(t, id, m); } catch (e) { if (e instanceof DomainError && e.code === "not_found") notFound(); throw e; }
  const accounts = (await accountBalances(t)).map((a) => ({ id: a.id, name: a.name }));
  const monthName = new Date(`${s.month}-15T12:00:00Z`).toLocaleDateString("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" }).replace(/^./, (c) => c.toUpperCase());
  const href = (mm: string) => `/app/financeiro/contas/${id}${mm === s.today.slice(0, 7) ? "" : `?m=${mm}`}`;
  return (
    <>
      <div className="crumbs"><Link href="/app/financeiro/contas">Contas</Link></div>
      <div className="page-head">
        <div><h1>Extrato · {s.account.name}</h1><p>Tudo que entrou e saiu desta conta, com o saldo depois de cada movimento.</p></div>
        {can(t, "finance.manage") && <TransferDialog accounts={accounts} today={s.today} />}
      </div>
      <div className="grid grid-4" style={{ marginBottom: 16 }}>
        <div className="stat"><div className="label">Saldo no início do mês</div><div className="value">{formatBRL(s.startBalance)}</div></div>
        <div className="stat"><div className="label">Entradas</div><div className="value" style={{ color: "var(--ok)" }}>{formatBRL(s.inflow)}</div></div>
        <div className="stat"><div className="label">Saídas</div><div className="value" style={{ color: "var(--danger)" }}>{formatBRL(s.outflow)}</div></div>
        <div className="stat"><div className="label">Saldo no fim do mês</div><div className="value" style={s.endBalance < 0n ? { color: "var(--danger)" } : undefined}>{formatBRL(s.endBalance)}</div>
          {s.pending.n > 0 && <div className="hint">+ {formatBRL(s.pending.value)} a liberar ({s.pending.n})</div>}</div>
      </div>
      <section className="card">
        <div className="row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 10, marginBottom: 10 }}>
          <div className="month-nav">
            <Link className="btn btn-ghost btn-sm" href={href(shiftMonth(s.month, -1))} aria-label="Mês anterior">‹</Link>
            <b>{monthName}</b>
            <Link className="btn btn-ghost btn-sm" href={href(shiftMonth(s.month, 1))} aria-label="Próximo mês">›</Link>
          </div>
        </div>
        {s.lines.length === 0 ? <div className="empty"><h3>Sem movimento em {monthName}</h3></div> : (
          <div className="table-wrap"><table className="fin-table">
            <thead><tr><th>Data</th><th>Descrição</th><th className="num">Valor</th><th className="num">Saldo</th></tr></thead>
            <tbody>
              <tr><td></td><td className="muted">Saldo anterior</td><td></td><td className="num money">{formatBRL(s.startBalance)}</td></tr>
              {s.lines.map((l) => (
                <tr key={l.id}>
                  <td className="nowrap">{br(l.settled_on)}</td>
                  <td>{l.order_id ? <Link href={`/app/pedidos/${l.order_id}`}>{l.description}</Link> : l.description}
                    <div className="muted small">{l.category}{l.counterparty && !l.transfer_id ? ` · ${l.counterparty}` : ""}
                      {(l.payment_method || l.payment_detail) && ` · ${[l.payment_method, l.payment_detail].filter(Boolean).join(" · ")}`}</div></td>
                  <td className="num money" style={{ color: l.value < 0n ? "var(--danger)" : "var(--ok)" }}>{l.value < 0n ? "− " : "+ "}{formatBRL(l.value < 0n ? -l.value : l.value)}</td>
                  <td className="num money" style={l.balance < 0n ? { color: "var(--danger)" } : undefined}>{formatBRL(l.balance)}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
        <p className="muted small" style={{ marginTop: 8 }}>Se o saldo não bate com o do banco: confira o <Link href="/app/financeiro/contas">saldo inicial</Link> e se algum pagamento
          ou transferência ficou sem lançar.</p>
      </section>
    </>
  );
}
