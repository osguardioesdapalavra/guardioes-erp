import Link from "next/link";
import { saveAccountAction } from "@/app/actions/finance";
import { ActionForm, Field, Submit } from "@/app/ui/forms";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { todayIn } from "@/server/lib/dates";
import { formatBRL } from "@/server/lib/money";
import { ACCOUNT_KINDS, accountBalances } from "@/server/modules/finance/finance";
import { cardsSummary } from "@/server/modules/finance/cards";
import { CardDialog } from "../card-forms";
import { requireTenant } from "@/server/web/session";
import { TransferDialog } from "../entry-forms";
import { FinTabs } from "../tabs";

export const metadata = { title: "Contas" };

function AccountFields({ a }: { a?: { id: string; name: string; kind: string; openingBalance: string; openingOn: string | null } }) {
  const k = a?.id ?? "new";
  return (
    <>
      {a && <input type="hidden" name="id" value={a.id} />}
      <Field name="name" label="Nome" defaultValue={a?.name} required placeholder="ex.: Nubank PJ" />
      <div className="field"><label htmlFor={`k-${k}`}>Tipo</label>
        <select id={`k-${k}`} name="kind" defaultValue={a?.kind ?? "banco"}>{Object.entries(ACCOUNT_KINDS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
      <div className="grid grid-2" style={{ gap: 12 }}>
        <Field name="openingBalance" label="Saldo inicial (R$)" inputMode="decimal" defaultValue={a ? a.openingBalance.replace(".", ",") : ""}
          help="Quanto tinha na conta antes do primeiro lançamento. Pode ser negativo (ex.: -150,00)." />
        <Field name="openingOn" label="Em" type="date" defaultValue={a?.openingOn ?? ""} />
      </div>
    </>
  );
}

export default async function Page() {
  const t = await requireTenant();
  if (!can(t, "finance.read")) return <NoAccess />;
  const [all, cards] = await Promise.all([accountBalances(t), cardsSummary(t)]);
  const balances = all.filter((a) => a.kind !== "cartao");
  const accLite = balances.map((a) => ({ id: a.id, name: a.name }));
  const manage = can(t, "finance.manage");
  const total = balances.reduce((a, b) => a + b.balance, 0n);
  return (
    <>
      <div className="page-head">
        <div><h1>Contas e cartões</h1><p>Onde o dinheiro está e o que se deve no cartão. Clique numa conta para ver o extrato com o saldo dia a dia.</p></div>
        {manage && <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          <CardDialog accounts={accLite} triggerClass="btn btn-green" />
          <TransferDialog accounts={accLite} today={todayIn(t.timezone)} /></div>}
      </div>
      <FinTabs on="contas" />
      <section className="card">
        <div className="table-wrap"><table>
          <thead><tr><th>Conta</th><th>Tipo</th><th>Saldo inicial</th><th className="num">Saldo hoje</th><th className="num">A liberar</th><th></th></tr></thead>
          <tbody>{balances.map((a) => (
            <tr key={a.id}>
              <td><Link href={`/app/financeiro/contas/${a.id}`}><b>{a.name}</b></Link></td>
              <td>{ACCOUNT_KINDS[a.kind as keyof typeof ACCOUNT_KINDS]}</td>
              <td className="money">{formatBRL(BigInt(Math.round(Number(a.openingBalance) * 100)))}{a.openingOn && <div className="muted small">em {a.openingOn.split("-").reverse().join("/")}</div>}</td>
              <td className="num money" style={a.balance < 0n ? { color: "var(--danger)" } : undefined}>{formatBRL(a.balance)}</td>
              <td className="num money">{a.incoming > 0n ? formatBRL(a.incoming) : "—"}</td>
              <td><Link className="btn btn-ghost btn-sm" href={`/app/financeiro/contas/${a.id}`}>Extrato</Link></td>
            </tr>
          ))}</tbody>
          <tfoot><tr><td colSpan={3}><b>Total</b></td><td className="num money"><b>{formatBRL(total)}</b></td><td colSpan={2}></td></tr></tfoot>
        </table></div>
        <p className="muted small" style={{ marginTop: 8 }}>Saldo de hoje = saldo inicial + tudo que foi baixado na conta (entradas, saídas e transferências).
          Se não bate com o banco, confira o saldo inicial ou o extrato do mês.</p>
      </section>
      <section className="card">
        <div className="card-head"><h2>Cartões de crédito</h2></div>
        {cards.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>Nenhum cartão. Cadastre com o dia de fechamento e de vencimento: as compras caem na fatura certa sozinhas.</p>
        ) : (
          <div className="table-wrap"><table>
            <thead><tr><th>Cartão</th><th>De quem</th><th>Fecha / vence</th><th className="num">Fatura</th><th className="num">Limite livre</th><th></th></tr></thead>
            <tbody>{cards.map((c) => (
              <tr key={c.id}>
                <td><Link href={`/app/financeiro/cartoes/${c.id}`}><b>{c.name}</b></Link>{c.brand && <div className="muted small">{c.brand}</div>}</td>
                <td>{c.owner === "socio" ? "Pessoal do sócio" : "Empresa"}</td>
                <td>dia {c.closingDay} / dia {c.dueDay}<div className="muted small">melhor dia para comprar: {c.bestDay}</div></td>
                <td className="num money">{formatBRL(c.invoice.open > 0n ? c.invoice.open : 0n)}<div className="muted small">vence {c.invoice.dueOn.split("-").reverse().join("/")}</div></td>
                <td className="num money">{c.free === null ? "—" : formatBRL(c.free)}</td>
                <td><Link className="btn btn-ghost btn-sm" href={`/app/financeiro/cartoes/${c.id}`}>Fatura</Link></td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </section>
      {manage && (
        <div className="grid grid-2">
          <section className="card">
            <div className="card-head"><h2>Ajustar uma conta</h2></div>
            {balances.map((a) => (
              <details key={a.id} style={{ marginTop: 8 }}><summary>{a.name}</summary>
                <ActionForm action={saveAccountAction}><AccountFields a={a} /><div><Submit className="btn btn-ghost">Salvar conta</Submit></div></ActionForm>
              </details>
            ))}
          </section>
          <section className="card">
            <div className="card-head"><h2>Nova conta</h2></div>
            <ActionForm action={saveAccountAction} resetOnOk><AccountFields /><div><Submit className="btn btn-ghost">Criar conta</Submit></div></ActionForm>
          </section>
        </div>
      )}
    </>
  );
}
