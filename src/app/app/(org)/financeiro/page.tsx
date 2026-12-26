import Link from "next/link";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { formatBRL } from "@/server/lib/money";
import { accountBalances, listEntries, PAY_CATEGORIES, PAYMENT_FORMS, RECEIVE_CATEGORIES, type EntryFilter } from "@/server/modules/finance/finance";
import { cardsSummary } from "@/server/modules/finance/cards";
import { CardPurchaseDialog } from "./card-forms";
import { requireTenant } from "@/server/web/session";
import { EntriesTable } from "./entries-table";
import { NewEntryDialog, TransferDialog } from "./entry-forms";
import { FinTabs } from "./tabs";

export const metadata = { title: "Financeiro" };

type SP = { m?: string; d?: string; st?: string; q?: string; cat?: string; conta?: string; v?: string; novo?: string; n?: string };
const INV = { aberta: "fatura aberta", fechada: "fatura fechada", vencida: "fatura vencida", paga: "fatura paga", zerada: "sem compras" } as const;
const ST = ["vencidos", "hoje", "avencer", "liquidados"] as const;

const shiftMonth = (m: string, n: number) => {
  const [y, mo] = m.split("-").map(Number);
  const d = new Date(Date.UTC(y, mo - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};

export default async function Page({ searchParams }: { searchParams: Promise<SP> }) {
  const t = await requireTenant();
  if (!can(t, "finance.read")) return <NoAccess />;
  const sp = await searchParams;
  // links antigos (?v=pagar / ?v=liquidados) continuam funcionando
  const dir = sp.d === "receber" || sp.d === "pagar" ? sp.d : sp.v === "pagar" ? "pagar" : sp.v === "receber" ? "receber" : undefined;
  const st = (ST as readonly string[]).includes(sp.st ?? "") ? sp.st as EntryFilter["st"] : sp.v === "liquidados" ? "liquidados" : undefined;
  const f: EntryFilter = { month: sp.m, dir, st, q: sp.q?.trim() || undefined, category: sp.cat || undefined, accountId: /^[0-9a-f-]{36}$/.test(sp.conta ?? "") ? sp.conta : undefined };
  const [data, allBalances, cards] = await Promise.all([listEntries(t, f), accountBalances(t), cardsSummary(t)]);
  const balances = allBalances.filter((a) => a.kind !== "cartao");
  // veio do botão "+ Novo": abre a janela certa (um número novo a cada clique)
  const novo = (k: string) => (sp.novo === k ? Number(sp.n) || 1 : false);
  const { month, today, chips, rows, totals, categories } = data;
  const manage = can(t, "finance.manage");
  const qs = (p: Record<string, string | undefined>) => {
    const u = new URLSearchParams(Object.entries({ m: month === today.slice(0, 7) ? undefined : month, d: dir, st, q: f.q, cat: f.category, conta: f.accountId, ...p })
      .filter(([, v]) => v) as [string, string][]);
    return `/app/financeiro${u.size ? `?${u}` : ""}`;
  };
  const monthName = new Date(`${month}-15T12:00:00Z`).toLocaleDateString("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" }).replace(/^./, (c) => c.toUpperCase());
  const accounts = balances.map((a) => ({ id: a.id, name: a.name }));
  // categorias que já existem nos lançamentos (ex.: criadas antes) continuam disponíveis
  const all = [...PAY_CATEGORIES, ...RECEIVE_CATEGORIES] as string[];
  const extra = categories.filter((c) => !all.includes(c));
  const merge = (base: readonly string[]) => [...base, ...extra];
  const cats = { pagar: merge(PAY_CATEGORIES), receber: merge(RECEIVE_CATEGORIES) };
  const pay = dir === "pagar", rec = dir === "receber";
  const chip = (key: (typeof ST)[number], label: string, tone: string, extra?: string) => {
    const c = chips[key];
    return (
      <Link className={`chip ${tone} ${st === key ? "on" : ""}`} href={qs({ st: st === key ? undefined : key })} aria-pressed={st === key}>
        <div className="k">{label}</div>
        {dir ? <div className="v">{formatBRL(dir === "receber" ? c.in : c.out)}</div>
          : c.in === 0n && c.out === 0n ? <div className="v">{formatBRL(0n)}</div>
          : <div className="split">{c.in > 0n && <span className="in">+ {formatBRL(c.in)}</span>}{c.out > 0n && <span className="out">− {formatBRL(c.out)}</span>}</div>}
        <div className="n">{c.n} lançamento(s){extra ? ` · ${extra}` : ""}</div>
      </Link>
    );
  };
  const total = balances.reduce((a, b) => a + b.balance, 0n);
  return (
    <>
      <div className="page-head">
        <div><h1>Financeiro</h1>
          <p>Pedidos viram a receber e compras viram a pagar sozinhos. Aqui você lança o resto, dá baixa e acompanha o mês.</p></div>
        {manage && <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          <NewEntryDialog direction="pagar" today={today} accounts={accounts} cats={cats} forms={PAYMENT_FORMS} autoOpen={novo("despesa")} cards={cards} />
          <CardPurchaseDialog cards={cards} cats={cats.pagar} today={today} triggerClass="btn btn-green" autoOpen={novo("cartao")} />
          <NewEntryDialog direction="receber" today={today} accounts={accounts} cats={cats} forms={PAYMENT_FORMS} autoOpen={novo("receita")} />
          <TransferDialog accounts={accounts} today={today} autoOpen={novo("transferencia")} />
        </div>}
      </div>

      <FinTabs on="lancamentos" />

      <div className="acc-strip">
        <Link className="acc-card total" href="/app/financeiro/contas"><div className="k">Saldo nas contas</div><div className="v">{formatBRL(total)}</div></Link>
        {balances.map((a) => (
          <Link key={a.id} className="acc-card" href={`/app/financeiro/contas/${a.id}`}>
            <div className="k">{a.name}</div>
            <div className="v" style={a.balance < 0n ? { color: "var(--danger)" } : undefined}>{formatBRL(a.balance)}</div>
            {a.incoming > 0n && <div className="muted small">+ {formatBRL(a.incoming)} a liberar</div>}
          </Link>
        ))}
        {cards.map((c) => (
          <Link key={c.id} className="card-tile" href={`/app/financeiro/cartoes/${c.id}`}>
            <div className="k"><span>{c.name}{c.owner === "socio" ? " (pessoal)" : ""}</span><span className={`inv-badge ${c.invoice.status}`}>{INV[c.invoice.status]}</span></div>
            <div className="v">{formatBRL(c.invoice.open > 0n ? c.invoice.open : 0n)}</div>
            <div className="muted small">vence {c.invoice.dueOn.split("-").reverse().slice(0, 2).join("/")}{c.overdue > 0n ? ` · ${formatBRL(c.overdue)} vencido` : ""}</div>
            {c.limit !== null && c.limit > 0n && <div className="limit-bar" title="Limite usado"><span style={{ width: `${Math.min(100, Number((c.used * 100n) / c.limit))}%` }} /></div>}
          </Link>
        ))}
      </div>

      <section className="card">
        <div className="row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
          <div className="month-nav">
            <Link className="btn btn-ghost btn-sm" href={qs({ m: shiftMonth(month, -1), st: st === "vencidos" ? undefined : st })} aria-label="Mês anterior">‹</Link>
            <b>{monthName}</b>
            <Link className="btn btn-ghost btn-sm" href={qs({ m: shiftMonth(month, 1), st: st === "vencidos" ? undefined : st })} aria-label="Próximo mês">›</Link>
            {month !== today.slice(0, 7) && <Link className="btn btn-ghost btn-sm" href={qs({ m: undefined })}>Hoje</Link>}
          </div>
          <nav className="seg" aria-label="Tipo">
            <Link className={!dir ? "on" : ""} href={qs({ d: undefined })}>Tudo</Link>
            <Link className={rec ? "on" : ""} href={qs({ d: "receber" })}>A receber</Link>
            <Link className={pay ? "on" : ""} href={qs({ d: "pagar" })}>A pagar</Link>
          </nav>
        </div>

        <div className="chips">
          {chip("vencidos", "Vencidos", "danger", "de qualquer mês")}
          {chip("hoje", "Vencem hoje", "warn")}
          {chip("avencer", "A vencer no mês", "")}
          {chip("liquidados", pay ? "Pagos no mês" : rec ? "Recebidos no mês" : "Pagos e recebidos", "ok")}
        </div>

        <form className="row" action="/app/financeiro" style={{ flexWrap: "wrap", gap: 8, alignItems: "flex-end", marginBottom: 10 }}>
          {month !== today.slice(0, 7) && <input type="hidden" name="m" value={month} />}
          {dir && <input type="hidden" name="d" value={dir} />}
          {st && <input type="hidden" name="st" value={st} />}
          <div className="field" style={{ margin: 0 }}><label htmlFor="q">Buscar</label>
            <input id="q" name="q" defaultValue={f.q} placeholder="Descrição, fornecedor, cliente, P00012…" style={{ width: 240 }} /></div>
          <div className="field" style={{ margin: 0 }}><label htmlFor="cat">Categoria</label>
            <select id="cat" name="cat" defaultValue={f.category ?? ""}><option value="">Todas</option>{categories.map((c) => <option key={c}>{c}</option>)}</select></div>
          <div className="field" style={{ margin: 0 }}><label htmlFor="conta">Conta</label>
            <select id="conta" name="conta" defaultValue={f.accountId ?? ""}><option value="">Todas</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></div>
          <button className="btn btn-ghost btn-sm">Filtrar</button>
          {(f.q || f.category || f.accountId || st || dir) && <Link className="btn btn-ghost btn-sm" href={qs({ q: undefined, cat: undefined, conta: undefined, st: undefined, d: undefined })}>Limpar filtros</Link>}
        </form>

        {f.q && !st && <p className="muted small" style={{ marginTop: 0 }}>Buscando “{f.q}” em todos os meses.</p>}
        {st === "vencidos" && <p className="muted small" style={{ marginTop: 0 }}>Mostrando tudo que venceu e não foi baixado, de qualquer mês.</p>}
        {!st && chips.vencidos.n > 0 && (
          <div className="alert warn" style={{ marginBottom: 10 }}>
            {chips.vencidos.n} lançamento(s) vencido(s) somando {formatBRL(chips.vencidos.v)}. <Link href={qs({ st: "vencidos" })}>Ver vencidos</Link>
          </div>
        )}

        {rows.length === 0 ? (
          <div className="empty"><h3>Nada aqui</h3><p className="muted">Nenhum lançamento {st || f.q || f.category || f.accountId ? "com esse filtro" : `em ${monthName}`}.</p></div>
        ) : (
          <EntriesTable rows={rows.map((r) => ({ ...r, value: r.value.toString() }))} today={today} accounts={accounts} cats={cats} forms={PAYMENT_FORMS} manage={manage} />
        )}
        <div className="fin-foot">
          {!pay && <span style={{ color: "var(--ok)" }}>Entradas {formatBRL(totals.in)}</span>}
          {!rec && <span style={{ color: "var(--danger)" }}>Saídas {formatBRL(totals.out)}</span>}
          {!dir && <span>Resultado {formatBRL(totals.in - totals.out)}</span>}
        </div>
        <p className="muted small" style={{ marginTop: 8 }}>
          Em aberto aparece pela data de vencimento; pago/recebido, pela data em que o dinheiro entrou ou saiu. Vendas do Mercado Pago e do Mercado Livre
          já vêm com a tarifa descontada e se baixam sozinhas na data de liberação. Saques do Mercado Pago para o banco: use “Transferir entre contas”.
        </p>
      </section>
    </>
  );
}
