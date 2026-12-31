import Link from "next/link";
import { NoAccess } from "@/app/ui/no-access";
import { formatBRL, parseMoney } from "@/server/lib/money";
import { can } from "@/server/modules/access/context";
import { mercadoLivreBoard, PAYMENT_FORMS } from "@/server/modules/finance/finance";
import { formatOrderNumber } from "@/server/modules/sales/format";
import { requireTenant } from "@/server/web/session";
import { PayDialog } from "../pay-dialog";
import { FinTabs } from "../tabs";

export const metadata = { title: "Mercado Livre · Financeiro" };
const br = (iso: string) => iso.split("-").reverse().join("/");
const wd = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString("pt-BR", { weekday: "long", day: "2-digit", month: "2-digit" });

/** Dinheiro do Mercado Livre: a liberar (calendário), atrasado, disponível na conta e o que já caiu. */
export default async function Page() {
  const t = await requireTenant();
  if (!can(t, "finance.read")) return <NoAccess />;
  const b = await mercadoLivreBoard(t);
  const manage = can(t, "finance.manage");
  const days = [...new Set(b.rows.map((r) => r.due))];
  const accounts = b.account ? [{ id: b.account.id, name: b.account.name }] : [];
  return (
    <>
      <div className="page-head">
        <div><h1>Financeiro</h1><p>O dinheiro das vendas do Mercado Livre: o que ainda vai ser liberado, o que já está na conta e o que já caiu.</p></div>
      </div>
      <FinTabs on="ml" />

      <section className="fin-kpis" aria-label="Mercado Livre">
        <div className="tile"><div className="label">A liberar</div><div className="value sm">{formatBRL(b.pending)}</div>
          <div className="hint">{b.rows.length} venda(s), já sem tarifa e frete</div></div>
        <div className={`tile ${b.late > 0n ? "danger" : ""}`}><div className="label">Passou da previsão</div><div className="value sm">{formatBRL(b.late)}</div>
          <div className="hint">{b.lateCount ? `${b.lateCount} venda(s): confira no app do Mercado Livre` : "nada atrasado"}</div></div>
        <div className={`tile ${b.balance < 0n ? "danger" : "ok"}`}><div className="label">Disponível na conta</div><div className="value sm">{formatBRL(b.balance)}</div>
          <div className="hint">já liberado; saque para o Banco é uma transferência</div></div>
      </section>

      <section className="card" style={{ marginTop: 16 }}>
        <div className="card-head"><h2>Calendário do que vai ser liberado</h2><span className="muted small">confira no app: Mercado Pago › Calendário (a receber)</span></div>
        {b.rows.length === 0 ? <p className="muted">Nada a liberar. Tudo o que foi vendido já caiu na conta.</p> : days.map((d) => {
          const rs = b.rows.filter((r) => r.due === d);
          const tot = rs.reduce((a, r) => a + parseMoney(r.net), 0n);
          return (
            <div key={d} className={`ml-day ${d < b.today ? "late" : ""}`}>
              <div className="ml-day-head"><b>{wd(d)}</b>{d < b.today && <span className="badge warn">passou da previsão</span>}<span className="money">+ {formatBRL(tot)}</span></div>
              <div className="table-wrap"><table>
                <tbody>{rs.map((r) => (
                  <tr key={r.id}>
                    <td><Link href={`/app/pedidos/${r.order_id}`}>{formatOrderNumber(r.number)}</Link> · {r.counterparty}
                      <div className="muted small">{r.order_status === "entregue" ? "entregue" : r.order_status === "enviado" ? "a caminho" : "a enviar"}</div></td>
                    <td className="money">{formatBRL(parseMoney(r.net))}<div className="muted small">venda {formatBRL(parseMoney(r.amount))} − tarifa e frete {formatBRL(parseMoney(r.fee))}</div></td>
                    <td className="nowrap" style={{ textAlign: "right" }}>{manage && <PayDialog id={r.id} direction="receber" description={`${r.description} (Mercado Livre)`} today={b.today}
                      amount={(Number(parseMoney(r.net)) / 100).toFixed(2)} amountLabel={formatBRL(parseMoney(r.net))} accounts={accounts} defaultAccountId={b.account?.id ?? null} forms={PAYMENT_FORMS} />}</td>
                  </tr>))}</tbody>
              </table></div>
            </div>
          );
        })}
        <p className="muted small" style={{ marginBottom: 0 }}>Quando o Mercado Livre liberar, clique em <b>Receber</b> na venda (com a data em que caiu). O ERP não dá baixa sozinho pela previsão.</p>
      </section>

      {b.recent.length > 0 && (
        <section className="card" style={{ marginTop: 16 }}>
          <div className="card-head"><h2>Liberado nos últimos 30 dias</h2></div>
          <div className="table-wrap"><table>
            <thead><tr><th>Dia</th><th>Venda</th><th>Líquido</th></tr></thead>
            <tbody>{b.recent.map((r) => <tr key={r.id}><td>{br(r.settled)}</td><td>{formatOrderNumber(r.number)} · {r.counterparty}</td><td className="money">{formatBRL(parseMoney(r.net))}</td></tr>)}</tbody>
          </table></div>
        </section>
      )}
    </>
  );
}
