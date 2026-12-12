"use client";

import { useEffect, useId, useState } from "react";
import { counterpartyNamesAction, createEntryAction, transferAction, updateEntryAction } from "@/app/actions/finance";
import { ActionForm, Field, Submit } from "@/app/ui/forms";
import { Modal } from "@/app/ui/modal";

type Acc = { id: string; name: string };
type Cats = { receber: readonly string[]; pagar: readonly string[] };

export type EntryRowData = {
  id: string; direction: "receber" | "pagar"; status: "aberto" | "liquidado"; description: string; category: string;
  counterparty: string | null; amount: string; fee: string; due_on: string; settled_on: string | null; account_id: string | null;
  account_name: string | null; order_id: string | null; purchase_id: string | null; notes: string | null;
  payment_method: string | null; payment_detail: string | null; order_number: number | null; value: string;
};

const comma = (v: string) => v.replace(".", ",");

function CategorySelect({ id, cats, defaultValue }: { id: string; cats: readonly string[]; defaultValue?: string }) {
  const list = defaultValue && !cats.includes(defaultValue) ? [defaultValue, ...cats] : cats;
  return (
    <div className="field"><label htmlFor={id}>Categoria</label>
      <select id={id} name="category" defaultValue={defaultValue ?? ""} required>
        {!defaultValue && <option value="" disabled>Escolha…</option>}
        {list.map((c) => <option key={c}>{c}</option>)}</select></div>
  );
}

function PaidFields({ prefix, accounts, forms, defaultAccount, defaultForm = "Pix", defaultDetail }: {
  prefix: string; accounts: Acc[]; forms: readonly string[]; defaultAccount?: string | null; defaultForm?: string | null; defaultDetail?: string | null;
}) {
  return (
    <>
      <div className="grid grid-2" style={{ gap: 12 }}>
        <div className="field"><label htmlFor={`${prefix}-m`}>Forma de pagamento</label>
          <select id={`${prefix}-m`} name="paymentMethod" defaultValue={defaultForm ?? ""}>
            <option value="">—</option>{forms.map((f) => <option key={f}>{f}</option>)}</select></div>
        <div className="field"><label htmlFor={`${prefix}-a`}>Conta</label>
          <select id={`${prefix}-a`} name="accountId" defaultValue={defaultAccount ?? accounts.find((a) => a.name === "Banco")?.id ?? accounts[0]?.id}>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></div>
      </div>
      <Field name="paymentDetail" label="Detalhe (opcional)" maxLength={120} defaultValue={defaultDetail ?? ""}
        placeholder="ex.: cartão Nubank final 1234, comprovante…" />
    </>
  );
}

/** "+ Despesa" / "+ Receita": janela curta; forma e conta só aparecem se já foi pago. */
/** Fornecedor/cliente: sugere os nomes já usados enquanto digita (um nome por empresa). */
function CounterpartyField({ direction, label, defaultValue }: { direction: "pagar" | "receber"; label: string; defaultValue?: string }) {
  const [names, setNames] = useState<string[]>([]);
  const list = `cp-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  useEffect(() => { let on = true; counterpartyNamesAction(direction).then((n) => { if (on) setNames(n); }); return () => { on = false; }; }, [direction]);
  return (
    <div>
      <Field name="counterparty" label={label} defaultValue={defaultValue} list={list} autoComplete="off"
        placeholder="Comece a digitar e escolha" />
      <datalist id={list}>{names.map((n) => <option key={n} value={n} />)}</datalist>
      <label className="small muted" style={{ display: "flex", gap: 6, alignItems: "center", marginTop: -6 }}>
        <input type="checkbox" name="counterpartyNew" /> É outro {direction === "pagar" ? "fornecedor" : "cliente"} (nome novo)
      </label>
    </div>
  );
}

export function NewEntryDialog({ direction, today, accounts, cats, forms }: {
  direction: "receber" | "pagar"; today: string; accounts: Acc[]; cats: Cats; forms: readonly string[];
}) {
  const [mode, setMode] = useState<"unica" | "parcelada" | "mensal">("unica");
  const [paid, setPaid] = useState(false);
  const pay = direction === "pagar";
  const p = `new-${direction}`;
  return (
    <Modal trigger={pay ? "+ Despesa" : "+ Receita"} triggerClass={pay ? "btn btn-primary" : "btn btn-accent"} title={pay ? "Nova despesa" : "Nova receita"} size="md">
      {() => (
        <ActionForm action={createEntryAction} resetOnOk onOk={() => { setPaid(false); setMode("unica"); }}>
          <input type="hidden" name="direction" value={direction} />
          <Field name="description" label="Descrição" required placeholder={pay ? "ex.: Energia elétrica, Filamento, Contador" : "ex.: Venda na feira"} />
          <div className="grid grid-2" style={{ gap: 12 }}>
            <CategorySelect id={`${p}-cat`} cats={cats[direction]} />
            <CounterpartyField direction={direction} label={pay ? "Fornecedor (opcional)" : "Cliente (opcional)"} />
          </div>
          <div className="grid grid-2" style={{ gap: 12 }}>
            <Field name="amount" label={mode === "parcelada" ? "Valor total (R$)" : "Valor (R$)"} inputMode="decimal" required />
            <Field name="dueOn" label={paid ? (pay ? "Pago em" : "Recebido em") : mode === "unica" ? "Vencimento" : "1º vencimento"} type="date" defaultValue={today} required />
          </div>
          <div className="grid grid-2" style={{ gap: 12 }}>
            <div className="field"><label htmlFor={`${p}-mode`}>Repetição</label>
              <select id={`${p}-mode`} name="mode" value={mode} onChange={(e) => setMode(e.target.value as typeof mode)} disabled={paid}>
                <option value="unica">Uma vez só</option>
                <option value="parcelada">Parcelado (divide o valor)</option>
                <option value="mensal">Repete todo mês (mesmo valor)</option>
              </select></div>
            {mode !== "unica" && !paid && <Field name="times" label={mode === "parcelada" ? "Em quantas parcelas" : "Por quantos meses"} inputMode="numeric" defaultValue={mode === "parcelada" ? "3" : "12"} required />}
          </div>
          {mode === "unica" && (
            <label className="check"><input type="checkbox" name="settleNow" checked={paid} onChange={(e) => setPaid(e.target.checked)} />
              {pay ? " Já foi pago" : " Já foi recebido"}</label>
          )}
          {paid && <PaidFields prefix={p} accounts={accounts} forms={forms} />}
          <Field name="notes" label="Observação (opcional)" />
          <div className="row" style={{ gap: 10 }}><Submit pendingText="Lançando…">Lançar</Submit>
            <span className="muted small">A janela fica aberta para você lançar a próxima.</span></div>
        </ActionForm>
      )}
    </Modal>
  );
}

/** Editar tudo de um lançamento. Valor só em aberto (pago: desfazer a baixa antes); o que veio de pedido tem o valor do pedido. */
export function EditEntryDialog({ r, accounts, cats, forms, today }: { r: EntryRowData; accounts: Acc[]; cats: Cats; forms: readonly string[]; today: string }) {
  const paid = r.status === "liquidado";
  const lockAmount = paid || !!r.order_id;
  return (
    <Modal trigger="Editar" triggerClass="menu-item" title={`Editar: ${r.description}`} size="md">
      {(close) => (
        <ActionForm action={updateEntryAction} onOk={close}>
          <input type="hidden" name="id" value={r.id} />
          <Field name="description" label="Descrição" defaultValue={r.description} required />
          <div className="grid grid-2" style={{ gap: 12 }}>
            <CategorySelect id={`ed-${r.id}-cat`} cats={cats[r.direction]} defaultValue={r.category} />
            <CounterpartyField direction={r.direction} label={r.direction === "pagar" ? "Fornecedor" : "Cliente"} defaultValue={r.counterparty ?? ""} />
          </div>
          <div className="grid grid-2" style={{ gap: 12 }}>
            <Field name="amount" label="Valor (R$)" inputMode="decimal" defaultValue={comma(r.amount)} readOnly={lockAmount}
              help={paid ? "Para mudar o valor, desfaça a baixa." : r.order_id ? "Vem do pedido: ajuste no pedido." : undefined} />
            <Field name="dueOn" label="Vencimento" type="date" defaultValue={r.due_on} required />
          </div>
          {paid && (
            <>
              <Field name="settledOn" label={r.direction === "pagar" ? "Pago em" : "Recebido em"} type="date" defaultValue={r.settled_on ?? today} max={today} required />
              <PaidFields prefix={`ed-${r.id}`} accounts={accounts} forms={forms} defaultAccount={r.account_id} defaultForm={r.payment_method} defaultDetail={r.payment_detail} />
            </>
          )}
          <Field name="notes" label="Observação" defaultValue={r.notes ?? ""} />
          <div><Submit>Salvar</Submit></div>
        </ActionForm>
      )}
    </Modal>
  );
}

/** Transferência entre contas (ex.: saque do Mercado Pago para o Banco). Não é receita nem despesa. */
export function TransferDialog({ accounts, today, triggerClass = "btn btn-ghost" }: { accounts: Acc[]; today: string; triggerClass?: string }) {
  const mp = accounts.find((a) => a.name === "Mercado Pago")?.id;
  const banco = accounts.find((a) => a.name === "Banco")?.id;
  return (
    <Modal trigger="Transferir entre contas" triggerClass={triggerClass} title="Transferência entre contas">
      {(close) => (
        <ActionForm action={transferAction} onOk={close}>
          <p className="muted small" style={{ marginTop: 0 }}>Ex.: saque do Mercado Pago para o banco. Não entra como receita nem despesa: só move o saldo.</p>
          <div className="grid grid-2" style={{ gap: 12 }}>
            <div className="field"><label htmlFor="tr-from">Sai de</label>
              <select id="tr-from" name="fromId" defaultValue={mp ?? accounts[0]?.id}>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></div>
            <div className="field"><label htmlFor="tr-to">Entra em</label>
              <select id="tr-to" name="toId" defaultValue={banco ?? accounts[1]?.id}>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></div>
          </div>
          <div className="grid grid-2" style={{ gap: 12 }}>
            <Field name="amount" label="Valor (R$)" inputMode="decimal" required />
            <Field name="on" label="Data" type="date" defaultValue={today} max={today} required />
          </div>
          <Field name="notes" label="Observação (opcional)" />
          <div><Submit pendingText="Registrando…">Transferir</Submit></div>
        </ActionForm>
      )}
    </Modal>
  );
}
