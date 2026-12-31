import Link from "next/link";
import { NoAccess } from "@/app/ui/no-access";
import { InOutChart } from "@/app/ui/charts";
import { can } from "@/server/modules/access/context";
import { formatBRL } from "@/server/lib/money";
import { monthResult, type MonthResult } from "@/server/modules/insights/finance-insights";
import { requireTenant } from "@/server/web/session";
import { Modal } from "@/app/ui/modal";
import { FinTabs } from "../tabs";
import { FixedList } from "./fixed-list";

export const metadata = { title: "Financeiro · Resultado do mês" };

const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const mName = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} de ${m.slice(0, 4)}`;
const mShort = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1].slice(0, 3)}/${m.slice(2, 4)}`;
const shiftMonth = (m: string, n: number) => {
  const [y, mo] = m.split("-").map(Number);
  const d = new Date(Date.UTC(y, mo - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};
const pctOf = (v: bigint, base: bigint) => (base > 0n ? `${(Number((v * 10000n) / base) / 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%` : "—");

type Row = { label: string; cur: bigint; prev: bigint; sign?: "+" | "−"; kind?: "total" | "sub" | "grand"; hint?: string };

function lines(c: MonthResult, p: MonthResult): Row[] {
  const prevOf = (list: { category: string; v: bigint }[], cat: string) => list.find((x) => x.category === cat)?.v ?? 0n;
  const merge = (a: { category: string; v: bigint }[], b: { category: string; v: bigint }[]) => [...new Set([...a, ...b].map((x) => x.category))];
  return [
    { label: "Vendas do mês (recebidas ou não)", cur: c.gross, prev: p.gross, sign: "+", hint: `${c.orders} pedido(s), pelo preço antes dos descontos; consignado entra no acerto` },
    ...(c.otherIncome || p.otherIncome ? [{ label: "Outras receitas", cur: c.otherIncome, prev: p.otherIncome, sign: "+" as const }] : []),
    { label: "Tarifas dos canais (Mercado Pago/Livre)", cur: c.fees, prev: p.fees, sign: "−" },
    ...merge(c.deductionsOther, p.deductionsOther).map((cat) => ({ label: cat, cur: prevOf(c.deductionsOther, cat), prev: prevOf(p.deductionsOther, cat), sign: "−" as const })),
    { label: "Receita líquida", cur: c.net, prev: p.net, kind: "total" },
    { label: "Custo dos produtos vendidos", cur: c.cogs, prev: p.cogs, sign: "−", hint: "peças, sachê e ficha pelo custo médio" },
    ...merge(c.variableCats, p.variableCats).map((cat) => ({ label: cat, cur: prevOf(c.variableCats, cat), prev: prevOf(p.variableCats, cat), sign: "−" as const })),
    { label: "Margem de contribuição", cur: c.contribution, prev: p.contribution, kind: "total", hint: "o que sobra das vendas para pagar as despesas fixas" },
    ...merge(c.fixedCats, p.fixedCats).map((cat) => ({ label: cat, cur: prevOf(c.fixedCats, cat), prev: prevOf(p.fixedCats, cat), sign: "−" as const })),
    { label: c.result >= 0n ? "Lucro do mês" : "Prejuízo do mês", cur: c.result, prev: p.result, kind: "grand" },
  ];
}

export default async function Page({ searchParams }: { searchParams: Promise<{ m?: string }> }) {
  const t = await requireTenant();
  if (!can(t, "finance.read")) return <NoAccess />;
  const { m } = await searchParams;
  const r = await monthResult(t, m);
  const { cur: c, prev: p } = r;
  const rev = c.gross + c.otherIncome;
  const href = (mm: string) => `/app/financeiro/resultado${mm === r.today.slice(0, 7) ? "" : `?m=${mm}`}`;
  const rows = lines(c, p);
  const gap = c.breakEven !== null ? c.breakEven - rev : null;
  return (
    <>
      <div className="page-head">
        <div><h1>Financeiro</h1><p>O que aconteceu no mês: quanto vendeu, quanto recebeu, quanto falta receber, e quanto o negócio ganhou (vendas − tarifas − custo do que foi vendido − despesas).</p></div>
      </div>
      <FinTabs on="resultado" />

      <div className="row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 10, marginBottom: 12 }}>
        <div className="month-nav">
          <Link className="btn btn-ghost btn-sm" href={href(shiftMonth(r.month, -1))} aria-label="Mês anterior">‹</Link>
          <b>{mName(r.month).replace(/^./, (x) => x.toUpperCase())}</b>
          <Link className="btn btn-ghost btn-sm" href={href(shiftMonth(r.month, 1))} aria-label="Próximo mês">›</Link>
        </div>
        {r.month === r.today.slice(0, 7) && <span className="badge info">mês em andamento</span>}
      </div>

      <section className="card glance" aria-label="O mês numa olhada">
        <div className="card-head"><h2>O mês numa olhada</h2><span className="muted small">vendido não é recebido: a venda conta quando acontece; o dinheiro, quando entra</span></div>
        <div className="fin-kpis" style={{ marginTop: 0 }}>
          <div className="tile"><div className="label">Vendido</div><div className="value sm">{formatBRL(rev)}</div>
            <div className="hint">{c.orders} pedido(s) · {c.packs} pacotes · o mesmo número do Comercial</div></div>
          <div className="tile ok"><div className="label">Recebido no mês</div><div className="value sm">{formatBRL(c.cash.received)}</div>
            <div className="hint">tudo o que entrou nas contas (vendas deste mês e de antes)</div></div>
          <div className="tile"><div className="label">A receber das vendas do mês</div><div className="value sm">{formatBRL(c.cash.due + c.cash.unbilled)}</div>
            <div className="hint">{formatBRL(c.cash.due)} a vencer{c.cash.unbilled > 0n ? ` · ${formatBRL(c.cash.unbilled)} sem nota/boleto (${c.cash.unbilledOrders} pedido(s): fature)` : ""}</div></div>
          <div className={`tile ${c.cash.late > 0n || c.cash.lateAll > 0n ? "danger" : ""}`}><div className="label">Atrasado</div><div className="value sm">{formatBRL(c.cash.late)}</div>
            <div className="hint">{c.cash.late > 0n ? `${c.cash.lateOrders} pedido(s) deste mês vencido(s)` : "nada vencido das vendas do mês"}
              {c.cash.lateAll > c.cash.late && <> · <Link href="/app/financeiro?d=receber&st=vencidos">{formatBRL(c.cash.lateAll)} atrasado no total</Link></>}</div></div>
        </div>
      </section>

      <h2 style={{ margin: "20px 0 8px", fontSize: 18 }}>Resultado</h2>
      <section className="fin-kpis" aria-label="Resumo do mês">
        <div className="tile"><div className="label">Vendas</div><div className="value sm">{formatBRL(rev)}</div><div className="hint">{c.orders} pedido(s) · ticket {formatBRL(c.avgTicket)}{c.discounts + c.freightSubsidy > 0n ? <> · <Link href={`/app/financeiro/cupons${r.month === r.today.slice(0, 7) ? "" : `?m=${r.month}`}`}>{formatBRL(c.discounts + c.freightSubsidy)} em descontos</Link></> : null}</div></div>
        <div className={`tile ${c.contribution < 0n ? "danger" : "ok"}`}><div className="label">Margem de contribuição</div><div className="value sm">{c.mcPct === null ? "—" : `${c.mcPct.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`}</div>
          <div className="hint">{c.packs > 0 ? <><b>{formatBRL(c.contribution / BigInt(c.packs))} por pacote</b> vendido ({c.packs} pacotes) · </> : null}sobraram {formatBRL(c.contribution)} no mês para pagar as fixas</div></div>
        <Modal title={`Despesas fixas · ${mName(r.month)}`} size="md" triggerClass="tile tile-btn"
          trigger={<><div className="label">Despesas fixas</div><div className="value sm">{formatBRL(c.fixed)}</div><div className="hint">anúncios, sistemas, contador, testes… · <u>ver a lista</u></div></>}>
          <FixedList c={c} month={r.month} isCurrent={r.month === r.today.slice(0, 7)} />
        </Modal>
        <div className={`tile ${c.result < 0n ? "danger" : "ok"}`}><div className="label">{c.result < 0n ? "Prejuízo" : "Lucro"}</div><div className="value sm">{formatBRL(c.result)}</div>
          <div className="hint">{rev > 0n ? `${pctOf(c.result, rev)} das vendas` : "sem vendas no mês"}</div></div>
      </section>

      <section className="card" style={{ marginTop: 16 }}>
        <div className="card-head"><h2>Ponto de equilíbrio</h2></div>
        {c.breakEven === null ? (
          <p className="muted" style={{ margin: 0 }}>Precisa de vendas no mês para calcular. Com venda, aqui aparece quanto é preciso vender para cobrir as despesas fixas.</p>
        ) : (
          <>
            <p style={{ margin: "0 0 10px", fontSize: 17 }}>Para cobrir as despesas fixas do mês é preciso vender <b>{formatBRL(c.breakEven)}</b>
              {c.packs > 0 && c.contribution > 0n ? <> (≈ <b>{Math.ceil(Number(c.fixed) / (Number(c.contribution) / c.packs)).toLocaleString("pt-BR")} pacotes</b> no mês, a {formatBRL(c.contribution / BigInt(c.packs))} de margem cada)</>
                : c.avgTicket > 0n && <> (≈ <b>{Math.ceil(Number(c.breakEven) / Number(c.avgTicket))} pedido(s)</b> no ticket médio)</>}.</p>
            <div className="goalbar-track" style={{ height: 16 }} role="img" aria-label={`Vendeu ${formatBRL(rev)} de ${formatBRL(c.breakEven)}`}>
              <div className="goalbar-fill" style={{ width: `${Math.min(100, Number((rev * 100n) / (c.breakEven || 1n)))}%`, background: rev >= c.breakEven ? "var(--ok)" : "var(--navy-2)" }} />
            </div>
            <p className="muted small" style={{ marginTop: 8 }}>{gap !== null && gap > 0n ? `Faltam ${formatBRL(gap)} em vendas para empatar.` : "As vendas já cobrem as despesas fixas: o que vender a mais é lucro."}</p>
          </>
        )}
      </section>

      <div className="grid-curve" style={{ marginTop: 16 }}>
        <section className="card" style={{ marginTop: 0 }}>
          <div className="card-head"><h2>Demonstrativo</h2><span className="muted small">{mShort(r.month)} × {mShort(shiftMonth(r.month, -1))}</span></div>
          <div className="table-wrap"><table className="dre">
            <thead><tr><th></th><th className="num">{mShort(r.month)}</th><th className="num">% vendas</th><th className="num">{mShort(shiftMonth(r.month, -1))}</th></tr></thead>
            <tbody>{rows.map((x, i) => (
              <tr key={i} className={x.kind ?? ""}>
                <td>{x.sign && <span className="sign">{x.sign}</span>}{x.label}{x.hint && <span className="sub">{x.hint}</span>}</td>
                <td className={`num money ${x.kind && x.cur < 0n ? "neg" : ""}`}>{formatBRL(x.cur)}</td>
                <td className="num muted">{pctOf(x.cur < 0n ? -x.cur : x.cur, rev)}</td>
                <td className={`num money muted ${x.kind && x.prev < 0n ? "neg" : ""}`}>{formatBRL(x.prev)}</td>
              </tr>))}</tbody>
          </table></div>
          <p className="muted small" style={{ marginTop: 8 }}>
            Vendas pela data em que aconteceram (site e balcão: quando pagou; a prazo: dia do pedido; consignado: no acerto). Despesas pela data de vencimento (pagas ou não). Compra de material não é despesa: vira estoque e entra como custo quando o produto é vendido.
          </p>
        </section>
        <section className="card" style={{ marginTop: 0 }}>
          <div className="card-head"><h2>Lucro ou prejuízo por mês</h2></div>
          <div className="chart-legend" style={{ marginBottom: 6 }}><span><i className="in" />Lucro</span><span><i className="out" />Prejuízo</span></div>
          <div className="chart-scroll end">
            <InOutChart width={460} note="↑ lucro · ↓ prejuízo · embaixo, o valor" months={r.series.map((s) => ({ label: mShort(s.m), inflow: s.result > 0n ? Number(s.result) / 100 : 0, outflow: s.result < 0n ? Number(-s.result) / 100 : 0 }))} />
          </div>
          <div className="eyebrow" style={{ margin: "16px 0 8px" }}>Fora do resultado (só caixa)</div>
          <ul className="plain-list">
            <li><span>Compras de material (viram estoque)</span><b>{formatBRL(c.below.stockPurchases)}</b></li>
            <li><span>Equipamentos (investimento)</span><b>{formatBRL(c.below.investments)}</b></li>
            <li><span>Retiradas do sócio</span><b>{formatBRL(c.below.withdrawals)}</b></li>
            <li><span>Aportes do sócio</span><b>{formatBRL(c.below.contributions)}</b></li>
          </ul>
        </section>
      </div>
    </>
  );
}
