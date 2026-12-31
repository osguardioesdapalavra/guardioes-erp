import Link from "next/link";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { formatBRL } from "@/server/lib/money";
import { accountBalances, PAY_CATEGORIES, PAYMENT_FORMS, RECEIVE_CATEGORIES } from "@/server/modules/finance/finance";
import { billsBoard, type BillInvoice, type BillRow } from "@/server/modules/finance/bills";
import { requireTenant } from "@/server/web/session";
import { EntriesTable } from "./entries-table";
import { FinTabs } from "./tabs";

export type BillsSP = { p?: string; de?: string; ate?: string; q?: string; cat?: string; conta?: string; pagos?: string };

const WD = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const dm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const dmy = (d: string) => d.split("-").reverse().join("/");
const wd = (d: string) => WD[new Date(`${d}T12:00:00Z`).getUTCDay()];
const PRESETS: [string, string][] = [["vencidos", "Vencidos"], ["hoje", "Hoje"], ["7", "Próximos 7 dias"], ["15", "Próximos 15 dias"], ["30", "Próximos 30 dias"], ["mes", "Este mês"], ["proximo", "Próximo mês"]];

/** Tela única de Contas a pagar / Contas a receber (muda só a direção). */
export async function BillsPage({ dir, sp }: { dir: "pagar" | "receber"; sp: BillsSP }) {
  const t = await requireTenant();
  if (!can(t, "finance.read")) return <NoAccess />;
  const pay = dir === "pagar";
  const accountId = /^[0-9a-f-]{36}$/.test(sp.conta ?? "") ? sp.conta : undefined;
  const preset = sp.de || sp.ate ? "livre" : sp.p;
  const f = { preset, from: sp.de, to: sp.ate, q: sp.q?.trim() || undefined, category: sp.cat || undefined, accountId, paid: sp.pagos === "1" };
  const [b, allBalances] = await Promise.all([billsBoard(t, dir, f), accountBalances(t)]);
  const accounts = allBalances.filter((a) => a.kind !== "cartao").map((a) => ({ id: a.id, name: a.name }));
  const filterAccounts = allBalances.map((a) => ({ id: a.id, name: a.name }));
  const manage = can(t, "finance.manage");
  const all = [...PAY_CATEGORIES, ...RECEIVE_CATEGORIES] as string[];
  const extra = b.categories.filter((c) => !all.includes(c));
  const cats = { pagar: [...PAY_CATEGORIES, ...extra], receber: [...RECEIVE_CATEGORIES, ...extra] };
  const base = pay ? "/app/financeiro/pagar" : "/app/financeiro/receber";
  const keep = { q: f.q, cat: f.category, conta: accountId, pagos: f.paid ? "1" : undefined };
  const qs = (p: Record<string, string | undefined>) => {
    const u = new URLSearchParams(Object.entries({ ...keep, ...p }).filter(([, v]) => v) as [string, string][]);
    return `${base}${u.size ? `?${u}` : ""}`;
  };
  const csv = `/api/v1/financeiro/contas?${new URLSearchParams(Object.entries({ dir, p: b.preset, de: b.preset === "livre" ? b.from : undefined, ate: b.preset === "livre" ? b.to : undefined, ...keep })
    .filter(([, v]) => v) as [string, string][])}`;
  const rowsOf = (rs: BillRow[]) => rs.map((r) => ({ ...r, value: r.value.toString() }));
  const word = pay ? "pagar" : "receber";
  const period = b.preset === "vencidos" ? "só os vencidos" : b.from === b.to ? `${wd(b.from)}, ${dmy(b.from)}` : `${dmy(b.from)} a ${dmy(b.to)}`;
  const cum = b.byDay.reduce<bigint[]>((a, d) => [...a, (a.at(-1) ?? 0n) + d.v], []);
  return (
    <>
      <div className="page-head">
        <div><h1>Contas a {word}</h1>
          <p>{pay ? "Tudo o que vence para pagar no período, com as faturas de cartão." : "Tudo o que tem para entrar no período: boletos, faturadas, Mercado Pago/Livre e o resto."} Os vencidos ficam sempre em cima.</p></div>
      </div>
      <FinTabs on={pay ? "pagar" : "receber"} />

      <section className="card">
        <div className="chips-row" role="group" aria-label="Período">
          {PRESETS.map(([k, label]) => <Link key={k} className={`pill ${b.preset === k ? "on" : ""}`} href={qs({ p: k })} aria-pressed={b.preset === k}>{label}</Link>)}
        </div>
        <form className="row" action={base} style={{ flexWrap: "wrap", gap: 8, alignItems: "flex-end", margin: "10px 0 0" }}>
          <input type="hidden" name="p" value="livre" />
          <div className="field" style={{ margin: 0 }}><label htmlFor="de">De</label><input id="de" name="de" type="date" defaultValue={b.preset === "vencidos" ? "" : b.from} /></div>
          <div className="field" style={{ margin: 0 }}><label htmlFor="ate">Até</label><input id="ate" name="ate" type="date" defaultValue={b.preset === "vencidos" ? "" : b.to} /></div>
          <div className="field" style={{ margin: 0 }}><label htmlFor="q">Buscar</label><input id="q" name="q" defaultValue={f.q} placeholder={pay ? "Descrição, fornecedor…" : "Descrição, cliente, P00012…"} style={{ width: 200 }} /></div>
          <div className="field" style={{ margin: 0 }}><label htmlFor="cat">Categoria</label>
            <select id="cat" name="cat" defaultValue={f.category ?? ""}><option value="">Todas</option>{b.categories.map((c) => <option key={c}>{c}</option>)}</select></div>
          <div className="field" style={{ margin: 0 }}><label htmlFor="conta">Conta</label>
            <select id="conta" name="conta" defaultValue={accountId ?? ""}><option value="">Todas</option>{filterAccounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></div>
          <label className="bills-paid"><input type="checkbox" name="pagos" value="1" defaultChecked={f.paid} /> mostrar {pay ? "os já pagos" : "os já recebidos"}</label>
          <button className="btn btn-ghost btn-sm">Filtrar</button>
          {(f.q || f.category || accountId || f.paid || b.preset !== "30") && <Link className="btn btn-ghost btn-sm" href={base}>Limpar</Link>}
          <a className="btn btn-ghost btn-sm" href={csv} style={{ marginLeft: "auto" }}>⬇ Baixar planilha</a>
        </form>
        <p className="muted small" style={{ margin: "8px 0 0" }}>Período: <b>{period}</b>{(f.category || f.q) && pay ? " · com categoria ou busca, as faturas de cartão não entram (elas juntam várias categorias)" : ""}</p>
      </section>

      <section className="fin-kpis" aria-label="Resumo" style={{ marginTop: 14 }}>
        <div className={`tile ${b.totals.late > 0n ? "danger" : ""}`}><div className="label">Vencido</div><div className="value sm">{formatBRL(b.totals.late)}</div>
          <div className="hint">{b.totals.lateN ? `${b.totals.lateN} lançamento(s) de qualquer data` : `nada vencido para ${word}`}</div></div>
        <div className="tile"><div className="label">{b.preset === "vencidos" ? "No período" : `A ${word} no período`}</div><div className="value sm">{formatBRL(b.totals.period)}</div>
          <div className="hint">{b.totals.periodN} lançamento(s){b.preset === "vencidos" ? "" : ` · ${period}`}</div></div>
        <div className="tile"><div className="label">Total (vencido + período)</div><div className="value sm">{formatBRL(b.totals.late + b.totals.period)}</div>
          <div className="hint">{f.paid ? `${pay ? "pagos" : "recebidos"} no período: ${formatBRL(b.totals.paid)}` : `o que falta ${word}`}</div></div>
        <div className={`tile ${b.cash.end < 0n ? "danger" : "ok"}`}><div className="label">Saldo previsto em {dm(b.to)}</div><div className="value sm">{formatBRL(b.cash.end)}</div>
          <div className="hint">saldo de hoje {formatBRL(b.cash.now)} + a receber − a pagar até lá{b.cash.lowest.balance < b.cash.end && b.cash.lowest.balance < b.cash.now ? ` · menor saldo ${formatBRL(b.cash.lowest.balance)} em ${dm(b.cash.lowest.day)}` : ""}</div></div>
      </section>

      {b.byDay.length > 0 && (
        <section className="card" style={{ marginTop: 14 }}>
          <div className="card-head"><h2>Por dia</h2><span className="muted small">o que vence em cada dia do período{b.totals.late > 0n ? " (os vencidos estão à parte)" : ""}</span></div>
          <div className="table-wrap"><table className="by-day">
            <thead><tr><th>Dia</th><th className="num">Lançamentos</th><th className="num">Valor</th><th className="num">Acumulado</th></tr></thead>
            <tbody>{b.byDay.map((d, i) => (
              <tr key={d.day} className={d.day === b.today ? "today" : undefined}><td><b>{dm(d.day)}</b> <span className="muted small">{d.day === b.today ? "hoje" : wd(d.day)}</span></td>
                <td className="num">{d.n}</td><td className="num money">{formatBRL(d.v)}</td><td className="num money muted">{formatBRL(cum[i])}</td></tr>))}</tbody>
          </table></div>
        </section>
      )}

      {(b.late.length > 0 || b.invLate.length > 0) && (
        <section className="card" style={{ marginTop: 14, borderColor: "var(--danger)" }}>
          <div className="card-head"><h2 style={{ color: "var(--danger)" }}>Vencidos</h2><b style={{ color: "var(--danger)" }}>{formatBRL(b.totals.late)}</b></div>
          <Invoices list={b.invLate} />
          {b.late.length > 0 && <EntriesTable rows={rowsOf(b.late)} today={b.today} accounts={accounts} cats={cats} forms={PAYMENT_FORMS} manage={manage} />}
        </section>
      )}

      {b.preset !== "vencidos" && (
        <section className="card" style={{ marginTop: 14 }}>
          <div className="card-head"><h2>A {word} · {period}</h2><b>{formatBRL(b.totals.period)}</b></div>
          {b.upcoming.length === 0 && b.invUp.length === 0 ? <div className="empty"><h3>Nada a {word} no período</h3><p className="muted">Escolha outro período acima.</p></div> : (
            <>
              <Invoices list={b.invUp} />
              {b.upcoming.length > 0 && <EntriesTable rows={rowsOf(b.upcoming)} today={b.today} accounts={accounts} cats={cats} forms={PAYMENT_FORMS} manage={manage} />}
            </>
          )}
        </section>
      )}

      {f.paid && (
        <section className="card" style={{ marginTop: 14 }}>
          <div className="card-head"><h2>{pay ? "Pagos" : "Recebidos"} no período</h2><b style={{ color: pay ? "var(--danger)" : "var(--ok)" }}>{formatBRL(b.totals.paid)}</b></div>
          {b.paid.length === 0 ? <p className="muted">Nada {pay ? "pago" : "recebido"} no período.</p>
            : <EntriesTable rows={rowsOf(b.paid)} today={b.today} accounts={accounts} cats={cats} forms={PAYMENT_FORMS} manage={manage} />}
          {pay && <p className="muted small">Pagamentos de fatura de cartão são transferências e aparecem no extrato da conta e na fatura.</p>}
        </section>
      )}
    </>
  );
}

function Invoices({ list }: { list: BillInvoice[] }) {
  if (!list.length) return null;
  return (
    <div className="table-wrap" style={{ marginBottom: 10 }}><table className="fin-table">
      <thead><tr><th>Vence</th><th>Fatura do cartão</th><th className="num">Em aberto</th><th /></tr></thead>
      <tbody>{list.map((i) => (
        <tr key={`${i.cardId}-${i.dueOn}`}><td className="nowrap">{dm(i.dueOn)}</td><td>💳 <b>{i.cardName}</b><div className="muted small">soma das compras no cartão</div></td>
          <td className="num money" style={{ color: "var(--danger)" }}>− {formatBRL(i.open)}</td>
          <td className="nowrap" style={{ textAlign: "right" }}><Link className="btn btn-ghost btn-sm" href={`/app/financeiro/cartoes/${i.cardId}`}>Ver fatura</Link></td></tr>
      ))}</tbody>
    </table></div>
  );
}
