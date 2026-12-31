import Link from "next/link";
import { formatBRL } from "@/server/lib/money";
import type { MonthResult } from "@/server/modules/insights/finance-insights";

const dm = (d: string) => d.split("-").reverse().slice(0, 2).join("/");

/** As despesas fixas do mês, uma a uma: o que é, onde está (conta ou cartão), vencimento e situação. */
export function FixedList({ c, month, isCurrent }: { c: MonthResult; month: string; isCurrent: boolean }) {
  const byCat = new Map<string, MonthResult["fixedEntries"]>();
  for (const e of c.fixedEntries) byCat.set(e.category, [...(byCat.get(e.category) ?? []), e]);
  const cats = [...byCat.entries()].sort((a, b) => Number(b[1].reduce((s, x) => s + x.v, 0n) - a[1].reduce((s, x) => s + x.v, 0n)));
  const link = (q: string) => `/app/financeiro?${new URLSearchParams({ ...(isCurrent ? {} : { m: month }), d: "pagar", q })}`;
  if (!c.fixedEntries.length && !c.testCost && !c.lossCost) return <p className="muted">Nenhuma despesa fixa neste mês.</p>;
  return (
    <>
      <p className="muted small" style={{ marginTop: 0 }}>Despesas lançadas no Financeiro com vencimento neste mês, fora compras de estoque e pedidos. Clique na descrição para abrir o lançamento.</p>
      <div className="table-wrap"><table className="fixed-list">
        <thead><tr><th>Despesa</th><th>Onde está</th><th>Vence</th><th>Situação</th><th className="money">Valor</th></tr></thead>
        <tbody>
          {cats.map(([cat, rows]) => (
            <FixedGroup key={cat} cat={cat} rows={rows} link={link} />
          ))}
          {c.testCost > 0n && <tr className="grp"><td colSpan={4}><b>Testes e protótipos</b> <span className="muted small">filamento e máquina dos testes · <Link href="/app/producao/apontamentos">ver apontamentos</Link></span></td><td className="money"><b>{formatBRL(c.testCost)}</b></td></tr>}
          {c.lossCost > 0n && <tr className="grp"><td colSpan={4}><b>Perdas de produção</b> <span className="muted small">bandejas que falharam · <Link href="/app/producao/apontamentos">ver apontamentos</Link></span></td><td className="money"><b>{formatBRL(c.lossCost)}</b></td></tr>}
        </tbody>
        <tfoot><tr><td colSpan={4}><b>Total das despesas fixas</b></td><td className="money"><b>{formatBRL(c.fixed)}</b></td></tr></tfoot>
      </table></div>
    </>
  );
}

function FixedGroup({ cat, rows, link }: { cat: string; rows: MonthResult["fixedEntries"]; link: (q: string) => string }) {
  const total = rows.reduce((s, x) => s + x.v, 0n);
  return (
    <>
      <tr className="grp"><td colSpan={4}><b>{cat}</b> <span className="muted small">{rows.length} lançamento(s)</span></td><td className="money"><b>{formatBRL(total)}</b></td></tr>
      {rows.map((e) => (
        <tr key={e.id}>
          <td><Link href={link(e.description)}>{e.description}</Link>{e.counterparty && <div className="muted small">{e.counterparty}</div>}</td>
          <td className="small">{e.account ? <>{e.account_kind === "cartao" ? "💳 " : ""}{e.account}{e.account_kind === "cartao" && e.card_due ? <div className="muted small">fatura de {dm(e.card_due)}</div> : null}</> : <span className="muted">sem conta</span>}</td>
          <td className="small">{dm(e.due)}</td>
          <td>{e.status === "liquidado" ? <span className="badge ok">Pago</span> : <span className="badge warn">Em aberto</span>}</td>
          <td className="money">{formatBRL(e.v)}</td>
        </tr>
      ))}
    </>
  );
}
