import Link from "next/link";
import { notFound } from "next/navigation";
import { entryOpAction } from "@/app/actions/finance";
import { ActionForm, Submit } from "@/app/ui/forms";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { formatBRL, toDecimalString } from "@/server/lib/money";
import { DomainError } from "@/server/lib/errors";
import { accountBalances, PAY_CATEGORIES } from "@/server/modules/finance/finance";
import { cardInvoice, cardsSummary } from "@/server/modules/finance/cards";
import { requireTenant } from "@/server/web/session";
import { CardDialog, CardPurchaseDialog, PayInvoiceDialog } from "../../card-forms";

export const metadata = { title: "Fatura do cartão" };

const shiftMonth = (m: string, n: number) => {
  const [y, mo] = m.split("-").map(Number);
  const d = new Date(Date.UTC(y, mo - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};
const br = (d: string) => d.split("-").reverse().join("/");
const longDay = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("pt-BR", { day: "numeric", month: "long", timeZone: "UTC" });
const STATUS = { aberta: ["Fatura aberta", "var(--warn)"], fechada: ["Fatura fechada", "var(--warn)"], vencida: ["Fatura vencida", "var(--danger)"],
  paga: ["Fatura paga", "var(--ok)"], zerada: ["Sem compras", "var(--text-2)"] } as const;

export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ f?: string }> }) {
  const t = await requireTenant();
  if (!can(t, "finance.read")) return <NoAccess />;
  const { id } = await params;
  const { f } = await searchParams;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  let inv;
  try { inv = await cardInvoice(t, id, f); } catch (e) { if (e instanceof DomainError && e.code === "not_found") notFound(); throw e; }
  const [balances, cards] = await Promise.all([accountBalances(t), cardsSummary(t)]);
  const accounts = balances.filter((a) => a.kind !== "cartao").map((a) => ({ id: a.id, name: a.name }));
  const manage = can(t, "finance.manage");
  const c = inv.card;
  const socio = c.cardOwner === "socio";
  const monthName = new Date(`${inv.month}-15T12:00:00Z`).toLocaleDateString("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" });
  const href = (mm: string) => `/app/financeiro/cartoes/${id}${mm === inv.currentMonth ? "" : `?f=${mm}`}`;
  const [stLabel, stColor] = STATUS[inv.status];
  const lite = cards.map((x) => ({ id: x.id, name: x.name, owner: x.owner, closingDay: x.closingDay, dueDay: x.dueDay }));
  return (
    <>
      <div className="crumbs"><Link href="/app/financeiro">Financeiro</Link> · <Link href="/app/financeiro/contas">Contas e cartões</Link></div>
      <div className="inv-head">
        <span className="inv-pill">{c.name}{socio ? " · pessoal do sócio" : ""}</span>
        {manage && <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          <CardPurchaseDialog cards={lite} cats={PAY_CATEGORIES} today={inv.today} cardId={c.id} />
          {inv.open > 0n && <PayInvoiceDialog cardId={c.id} dueOn={inv.dueOn} open={toDecimalString(inv.open)} accounts={accounts}
            payAccountId={c.payAccountId} today={inv.today} socio={socio} />}
          <details className="row-menu">
            <summary aria-label="Mais ações do cartão" style={{ minHeight: 44, display: "flex", alignItems: "center" }}>⋯</summary>
            <div className="menu-pop">
              {inv.open > 0n && <PayInvoiceDialog cardId={c.id} dueOn={inv.dueOn} open={toDecimalString(inv.open)} accounts={accounts}
                payAccountId={c.payAccountId} today={inv.today} socio={socio} partial trigger="Pagar parte da fatura" triggerClass="menu-item" />}
              <CardPurchaseDialog cards={lite} cats={PAY_CATEGORIES} today={inv.today} cardId={c.id} kind="estorno" triggerClass="menu-item" />
              <CardPurchaseDialog cards={lite} cats={PAY_CATEGORIES} today={inv.today} cardId={c.id} trigger="Ajustar fatura (IOF, anuidade, juros)" triggerClass="menu-item" />
              <Link className="menu-item" href={`/app/financeiro/contas/${c.id}`}>Histórico (extrato do cartão)</Link>
              <CardDialog accounts={accounts} trigger="Editar cartão" triggerClass="menu-item"
                card={{ id: c.id, name: c.name, owner: socio ? "socio" : "empresa", closingDay: c.closingDay, dueDay: c.dueDay,
                  limit: c.cardLimit, brand: c.brand, payAccountId: c.payAccountId }} />
            </div>
          </details>
        </div>}
      </div>

      <div className="inv-layout">
        <section className="card inv-main">
          <div className="row" style={{ justifyContent: "center", gap: 14, color: "var(--card-green)", marginBottom: 12 }}>
            <Link className="btn btn-ghost btn-sm" href={href(shiftMonth(inv.month, -1))} aria-label="Fatura anterior">‹</Link>
            <span className="month-pill">Fatura de {monthName}</span>
            <Link className="btn btn-ghost btn-sm" href={href(shiftMonth(inv.month, 1))} aria-label="Próxima fatura">›</Link>
          </div>
          {inv.items.length === 0 && inv.payments.length === 0 ? (
            <div className="empty"><h3>Nenhuma compra nesta fatura</h3><p className="muted">Compras feitas entre o fechamento anterior e {br(inv.closingOn)} caem aqui.</p></div>
          ) : (
            <div className="table-wrap"><table>
              <thead><tr><th>Compra</th><th>Descrição</th><th>Categoria</th><th className="num">Valor</th>{manage && <th><span className="sr-only">Ações</span></th>}</tr></thead>
              <tbody>
                {inv.items.map((r) => (
                  <tr key={r.id}>
                    <td className="nowrap">{br(r.settled_on).slice(0, 5)}</td>
                    <td><b>{r.description}</b> {r.nf && r.purchase_id && <Link className="inv-badge" href={`/app/compras/${r.purchase_id}`}>NF {r.nf}</Link>}
                      {r.counterparty && <div className="muted small">{r.counterparty}</div>}</td>
                    <td>{r.category}</td>
                    <td className="num money" style={{ color: r.direction === "pagar" ? "var(--danger)" : "var(--ok)" }}>
                      {r.direction === "pagar" ? "" : "− "}{formatBRL(BigInt(Math.round(Number(r.amount) * 100)))}</td>
                    {manage && <td>{!r.purchase_id && <ActionForm action={entryOpAction} className="" confirm={`Cancelar “${r.description}”? Sai da fatura.`}>
                      <input type="hidden" name="id" value={r.id} /><input type="hidden" name="op" value="cancel" />
                      <Submit className="btn btn-ghost btn-sm" pendingText="…">Cancelar</Submit></ActionForm>}</td>}
                  </tr>
                ))}
                {inv.payments.map((r) => (
                  <tr key={r.id} style={{ background: "var(--ok-bg)" }}>
                    <td className="nowrap">{br(r.settled_on).slice(0, 5)}</td>
                    <td><b>Pagamento da fatura</b><div className="muted small">{r.description}</div></td>
                    <td>—</td>
                    <td className="num money" style={{ color: "var(--ok)" }}>− {formatBRL(BigInt(Math.round(Number(r.amount) * 100)))}</td>
                    {manage && <td><ActionForm action={entryOpAction} className="" confirm="Desfazer este pagamento da fatura?">
                      <input type="hidden" name="id" value={r.id} /><input type="hidden" name="op" value="cancel" />
                      <Submit className="btn btn-ghost btn-sm" pendingText="…">Desfazer</Submit></ActionForm></td>}
                  </tr>
                ))}
              </tbody>
            </table></div>
          )}
          <p className="muted small" style={{ marginBottom: 0 }}>Cada compra conta como gasto <b>no mês em que foi feita</b>. Pagar a fatura só move o dinheiro da conta para o cartão: não conta de novo.</p>
        </section>

        <aside className="inv-side">
          <div className="inv-stat"><div className="k">Valor da fatura</div><div className="v">{formatBRL(inv.spent > 0n ? inv.spent : 0n)}</div>
            {inv.paid > 0n && <div className="muted small">pago {formatBRL(inv.paid)} · falta {formatBRL(inv.open > 0n ? inv.open : 0n)}</div>}</div>
          <div className="inv-stat"><div className="k">Situação</div><div className="v" style={{ color: stColor }}>{stLabel}</div></div>
          <div className="inv-stat"><div className="k">Fecha em</div><div className="v">{longDay(inv.closingOn)}</div></div>
          <div className="inv-stat"><div className="k">Vence em</div><div className="v">{longDay(inv.dueOn)}</div>
            {c.payAccountId && <div className="muted small">sai da conta: {accounts.find((a) => a.id === c.payAccountId)?.name ?? "—"}</div>}</div>
          {inv.limit !== null && inv.limit > 0n && (
            <div className="inv-stat"><div className="k">Limite usado</div>
              <div className="limit-bar" style={{ marginTop: 8 }}><span style={{ width: `${Math.min(100, Number((inv.used * 100n) / inv.limit))}%` }} /></div>
              <div className="muted small" style={{ marginTop: 6 }}>livre {formatBRL(inv.free ?? 0n)} de {formatBRL(inv.limit)}</div></div>
          )}
          <div className="tip tone-green">Melhor dia para comprar: <b>dia {c.closingDay}</b>.</div>
        </aside>
      </div>
    </>
  );
}
