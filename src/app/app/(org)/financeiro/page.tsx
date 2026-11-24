import Link from "next/link";
import { createEntryAction, entryOpAction, openTableAction, saveAccountAction } from "@/app/actions/finance";
import { ActionForm, Field, Submit } from "@/app/ui/forms";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { formatBRL, parseMoney } from "@/server/lib/money";
import { ACCOUNT_KINDS, financeOverview, PAY_CATEGORIES, PAYMENT_FORMS, RECEIVE_CATEGORIES } from "@/server/modules/finance/finance";
import { CHANNEL_LABEL } from "@/server/modules/sales/format";
import { requireTenant } from "@/server/web/session";
import { PayDialog } from "./pay-dialog";

export const metadata = { title: "Financeiro" };

const br = (d: string | null) => (d ? d.split("-").reverse().join("/") : "—");

export default async function Page({ searchParams }: { searchParams: Promise<{ v?: string }> }) {
  const t = await requireTenant();
  if (!can(t, "finance.read")) return <NoAccess />;
  const sp = await searchParams;
  const view = sp.v === "pagar" || sp.v === "liquidados" ? sp.v : "receber";
  const { totals: k, accounts, entries, today } = await financeOverview(t, { view });
  const manage = can(t, "finance.manage");
  const net = (e: (typeof entries)[number]["e"]) => parseMoney(e.amount) - parseMoney(e.fee);
  const tab = (v: string, label: string) => (
    <Link className={`btn btn-sm ${view === v ? "btn-primary" : "btn-ghost"}`} href={v === "receber" ? "/app/financeiro" : `/app/financeiro?v=${v}`}>{label}</Link>
  );
  const accountOptions = accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>);
  return (
    <>
      <div className="page-head"><div><h1>Financeiro</h1>
        <p>Todo pedido vira um a receber e toda compra lançada vira um a pagar, sozinhos. Aqui você dá baixa quando o dinheiro entra ou sai.</p></div></div>

      <div className="grid grid-4" style={{ marginBottom: 16 }}>
        <div className="stat"><div className="label">Saldo nas contas</div><div className="value">{formatBRL(k.cash)}</div>
          <div className="hint">soma das contas abaixo</div></div>
        <div className="stat"><div className="label">A receber</div><div className="value">{formatBRL(k.recOpen)}</div>
          <div className="hint">{formatBRL(k.rec30)} nos próximos 30 dias (já sem tarifas)</div></div>
        <div className="stat"><div className="label">Recebimentos vencidos</div><div className="value" style={k.recLateN ? { color: "var(--danger)" } : undefined}>{formatBRL(k.recLate)}</div>
          <div className="hint">{k.recLateN} lançamento(s) — cobrar ou ajustar a data</div></div>
        <div className="stat"><div className="label">A pagar</div><div className="value">{formatBRL(k.payOpen)}</div>
          <div className="hint">{formatBRL(k.pay30)} em 30 dias{k.payLateN ? ` · ${k.payLateN} vencido(s)` : ""}</div></div>
      </div>

      <section className="card">
        <div className="card-head"><h2>Lançamentos</h2>
          <div className="row">{tab("receber", "A receber")}{tab("pagar", "A pagar")}{tab("liquidados", "Liquidados")}</div></div>
        {entries.length === 0 ? (
          <div className="empty"><h3>Nada {view === "liquidados" ? "liquidado" : "em aberto"} aqui</h3></div>
        ) : view === "liquidados" ? (
          <div className="table-wrap"><table>
            <thead><tr><th>Data</th><th>Descrição</th><th>Conta</th><th>Bruto</th><th>Tarifa</th><th>Líquido</th><th></th></tr></thead>
            <tbody>{entries.map(({ e, account, orderNumber }) => (
              <tr key={e.id}>
                <td>{br(e.settledOn)}</td>
                <td>{e.direction === "pagar" ? "↑ " : "↓ "}{orderNumber && e.orderId ? <Link href={`/app/pedidos/${e.orderId}`}>{e.description}</Link> : e.description}
                  <div className="muted small">{e.category}{e.counterparty ? ` · ${e.counterparty}` : ""}</div></td>
                <td>{account ?? "—"}{(e.paymentMethod || e.paymentDetail) && <div className="muted small">{[e.paymentMethod, e.paymentDetail].filter(Boolean).join(" · ")}</div>}</td>
                <td className="money">{formatBRL(parseMoney(e.amount))}</td>
                <td className="money">{parseMoney(e.fee) ? formatBRL(parseMoney(e.fee)) : "—"}</td>
                <td className="money" style={{ color: e.direction === "pagar" ? "var(--danger)" : undefined }}>
                  {e.direction === "pagar" ? "−" : ""}{formatBRL(e.direction === "pagar" ? parseMoney(e.amount) + parseMoney(e.fee) : net(e))}</td>
                <td>{manage && <ActionForm action={entryOpAction} className="row" confirm="Desfazer a baixa? O lançamento volta para em aberto.">
                  <input type="hidden" name="id" value={e.id} /><input type="hidden" name="op" value="reopen" />
                  <Submit className="btn btn-ghost btn-sm" pendingText="…">Desfazer</Submit></ActionForm>}</td>
              </tr>
            ))}</tbody>
          </table></div>
        ) : (
          <ActionForm action={openTableAction} resetOnOk>
            <div className="table-wrap"><table>
              <thead><tr>{manage && <th><span className="sr-only">Marcar</span></th>}<th>Vence</th><th>Descrição</th><th>Bruto</th>
                <th>{view === "receber" ? "Previsto líquido" : "Valor"}</th>{manage && <th><span className="sr-only">Baixar</span></th>}{manage && <th>Mudar vencimento</th>}</tr></thead>
              <tbody>{entries.map(({ e, orderNumber }) => {
                const late = e.dueOn < today;
                return (
                  <tr key={e.id}>
                    {manage && <td><input type="checkbox" name="ids" value={e.id} aria-label={`Marcar ${e.description}`} /></td>}
                    <td style={late ? { color: "var(--danger)", fontWeight: 600 } : undefined}>{br(e.dueOn)}{late && <div className="small">vencido</div>}</td>
                    <td>{orderNumber && e.orderId ? <Link href={`/app/pedidos/${e.orderId}`}>{e.description}</Link> : e.description}
                      <div className="muted small">{e.category}{e.counterparty ? ` · ${e.counterparty}` : ""}</div></td>
                    <td className="money">{formatBRL(parseMoney(e.amount))}</td>
                    <td className="money">{formatBRL(view === "receber" ? net(e) : parseMoney(e.amount))}
                      {parseMoney(e.fee) > 0n && <div className="muted small">tarifa {formatBRL(parseMoney(e.fee))}</div>}</td>
                    {manage && <td><PayDialog id={e.id} direction={e.direction} description={e.description} today={today}
                      amount={view === "receber" ? (Number(net(e)) / 100).toFixed(2) : e.amount}
                      amountLabel={formatBRL(view === "receber" ? net(e) : parseMoney(e.amount))}
                      accounts={accounts.map((a) => ({ id: a.id, name: a.name }))} defaultAccountId={e.accountId} forms={PAYMENT_FORMS} /></td>}
                    {manage && <td><div className="row" style={{ flexWrap: "nowrap" }}>
                      <label className="sr-only" htmlFor={`due_${e.id}`}>Novo vencimento</label>
                      <input id={`due_${e.id}`} name={`due_${e.id}`} type="date" defaultValue={e.dueOn} style={{ width: 150 }} />
                      <button className="btn btn-ghost btn-sm" name="op" value={`due:${e.id}`}>Salvar</button>
                      {!e.orderId && !e.purchaseId && <button className="btn btn-ghost btn-sm" name="op" value={`cancel:${e.id}`}>Cancelar</button>}
                    </div></td>}
                  </tr>
                );
              })}</tbody>
            </table></div>
            {manage && (
              <div className="row" style={{ flexWrap: "wrap", alignItems: "flex-end", gap: 12, marginTop: 12 }}>
                <div className="field" style={{ margin: 0 }}><label htmlFor="settledOn">{view === "receber" ? "Recebido em" : "Pago em"}</label>
                  <input id="settledOn" name="settledOn" type="date" defaultValue={today} max={today} /></div>
                <div className="field" style={{ margin: 0 }}><label htmlFor="accountId">Conta</label>
                  <select id="accountId" name="accountId">{accountOptions}</select></div>
                <div className="field" style={{ margin: 0 }}><label htmlFor="paymentMethod">Forma</label>
                  <select id="paymentMethod" name="paymentMethod" defaultValue=""><option value="">—</option>{PAYMENT_FORMS.map((f) => <option key={f}>{f}</option>)}</select></div>
                {view === "receber" && <div className="field" style={{ margin: 0 }}><label htmlFor="received">Valor que entrou (opcional, só 1 marcado)</label>
                  <input id="received" name="received" inputMode="decimal" placeholder="ex.: 106,85" style={{ width: 170 }} /></div>}
                <button className="btn btn-ghost" name="op" value="settle">Dar baixa nos marcados</button>
              </div>
            )}
            <p className="muted small" style={{ marginTop: 8 }}>
              {`Use o botão ${view === "receber" ? "Receber" : "Pagar"} da linha para registrar como foi (Pix, cartão, qual conta). Para vários de uma vez, marque e use "Dar baixa nos marcados". `}
              {view === "receber"
                ? "Mercado Livre e Mercado Pago já vêm com a tarifa descontada e o vencimento na data de liberação. Se entrou valor diferente, informe e a diferença vira tarifa."
                : "Compras lançadas aparecem aqui com vencimento na data da nota. Despesas fixas (energia, internet, MEI) você lança abaixo, com repetição mensal."}
            </p>
          </ActionForm>
        )}
      </section>

      <div className="grid grid-2">
        {manage && (
          <section className="card">
            <div className="card-head"><h2>Novo lançamento</h2></div>
            <ActionForm action={createEntryAction} resetOnOk>
              <div className="field"><label htmlFor="direction">Tipo</label>
                <select id="direction" name="direction" defaultValue={view === "pagar" ? "pagar" : "receber"}>
                  <option value="pagar">Despesa / a pagar</option><option value="receber">Receita / a receber</option></select></div>
              <Field name="description" label="Descrição" required placeholder="ex.: Energia elétrica" />
              <div className="field"><label htmlFor="category">Categoria</label>
                <select id="category" name="category">
                  <optgroup label="Despesas">{PAY_CATEGORIES.map((c) => <option key={c}>{c}</option>)}</optgroup>
                  <optgroup label="Receitas">{RECEIVE_CATEGORIES.map((c) => <option key={c}>{c}</option>)}</optgroup>
                </select></div>
              <Field name="counterparty" label="Fornecedor / cliente (opcional)" />
              <div className="grid grid-2" style={{ gap: 12 }}>
                <Field name="amount" label="Valor (R$)" inputMode="decimal" required />
                <Field name="dueOn" label="Vencimento" type="date" defaultValue={today} required />
              </div>
              <Field name="repeatMonths" label="Repetir por quantos meses" inputMode="numeric" defaultValue="1"
                help="Despesa fixa: 12 cria um lançamento por mês, no mesmo dia." />
              <label className="check"><input type="checkbox" name="settleNow" /> Já foi pago / recebido nessa data</label>
              <div className="field"><label htmlFor="accountIdNew">Conta (se já foi pago)</label>
                <select id="accountIdNew" name="accountId"><option value="">—</option>{accountOptions}</select></div>
              <Field name="notes" label="Observação (opcional)" />
              <div><Submit>Lançar</Submit></div>
            </ActionForm>
          </section>
        )}
        <section className="card">
          <div className="card-head"><h2>Contas</h2></div>
          <div className="table-wrap"><table>
            <thead><tr><th>Conta</th><th>Tipo</th><th>Saldo</th></tr></thead>
            <tbody>{accounts.map((a) => (
              <tr key={a.id}><td>{a.name}</td><td>{ACCOUNT_KINDS[a.kind as keyof typeof ACCOUNT_KINDS]}</td><td className="money">{formatBRL(a.balance)}</td></tr>
            ))}</tbody>
          </table></div>
          <p className="muted small" style={{ marginTop: 8 }}>Saldo = saldo inicial + tudo que foi baixado na conta. Para bater com o banco, ajuste o saldo inicial.</p>
          {manage && accounts.map((a) => (
            <details key={a.id} style={{ marginTop: 8 }}><summary>Editar {a.name}</summary>
              <ActionForm action={saveAccountAction}>
                <input type="hidden" name="id" value={a.id} />
                <Field name="name" label="Nome" defaultValue={a.name} required />
                <div className="field"><label htmlFor={`k-${a.id}`}>Tipo</label>
                  <select id={`k-${a.id}`} name="kind" defaultValue={a.kind}>{Object.entries(ACCOUNT_KINDS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
                <div className="grid grid-2" style={{ gap: 12 }}>
                  <Field name="openingBalance" label="Saldo inicial (R$)" inputMode="decimal" defaultValue={a.openingBalance.replace(".", ",")} />
                  <Field name="openingOn" label="Em" type="date" defaultValue={a.openingOn ?? ""} />
                </div>
                <div><Submit className="btn btn-ghost">Salvar conta</Submit></div>
              </ActionForm>
            </details>
          ))}
          {manage && (
            <details style={{ marginTop: 8 }}><summary>Nova conta</summary>
              <ActionForm action={saveAccountAction} resetOnOk>
                <Field name="name" label="Nome" required placeholder="ex.: Nubank PJ" />
                <div className="field"><label htmlFor="k-new">Tipo</label>
                  <select id="k-new" name="kind" defaultValue="banco">{Object.entries(ACCOUNT_KINDS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
                <div className="grid grid-2" style={{ gap: 12 }}>
                  <Field name="openingBalance" label="Saldo inicial (R$)" inputMode="decimal" />
                  <Field name="openingOn" label="Em" type="date" />
                </div>
                <div><Submit className="btn btn-ghost">Criar conta</Submit></div>
              </ActionForm>
            </details>
          )}
          <p className="muted small" style={{ marginTop: 12 }}>Venda de canal: {Object.entries(CHANNEL_LABEL).filter(([c]) => ["site", "mercado_livre"].includes(c)).map(([, l]) => l).join(" e ")} caem
            na conta do marketplace; o resto, na conta do meio de pagamento informado no pedido.</p>
        </section>
      </div>
    </>
  );
}

