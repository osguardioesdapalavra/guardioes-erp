"use client";

import Link from "next/link";
import { useEffect, useId, useState } from "react";
import { cardPurchaseAction, counterpartyNamesAction, payInvoiceAction, saveCardAction } from "@/app/actions/finance";
import { DateChips } from "@/app/ui/date-chips";
import { ActionForm, Field, Submit } from "@/app/ui/forms";
import { Modal } from "@/app/ui/modal";
import { invoiceDueFor } from "@/server/modules/finance/card-dates";

type Acc = { id: string; name: string };
export type CardLite = { id: string; name: string; owner: "empresa" | "socio"; closingDay: number; dueDay: number };
export type CardFull = CardLite & { limit: string | null; brand: string | null; payAccountId: string | null };

const BRANDS = ["Mastercard", "Visa", "Elo", "American Express", "Hipercard", "Outra"];
const days = Array.from({ length: 31 }, (_, i) => i + 1);

// ---------------------------------------------------------------- cadastro

/** Cadastrar ou editar um cartão: limite, de quem é, bandeira, conta que paga, fechamento e vencimento. */
export function CardDialog({ card, accounts, trigger = "+ Novo cartão", triggerClass = "btn btn-ghost" }: {
  card?: CardFull; accounts: Acc[]; trigger?: string; triggerClass?: string;
}) {
  const [owner, setOwner] = useState<"empresa" | "socio">(card?.owner ?? "empresa");
  const [closing, setClosing] = useState(card?.closingDay ?? 1);
  const k = card?.id ?? "new";
  return (
    <Modal trigger={trigger} triggerClass={triggerClass} title={card ? `Editar ${card.name}` : "Novo cartão de crédito"}>
      {() => (
        <ActionForm action={saveCardAction}>
          {card && <input type="hidden" name="id" value={card.id} />}
          <div className="field"><label htmlFor={`cd-${k}-lim`}>Limite</label>
            <input id={`cd-${k}-lim`} name="limit" className="big-money tone-green" inputMode="decimal" placeholder="R$ 0,00"
              defaultValue={card?.limit ? card.limit.replace(".", ",") : ""} /></div>
          <Field name="name" label="Nome do cartão" defaultValue={card?.name} required placeholder="ex.: Nubank PJ" />
          <div className="field">
            <span className="label">De quem é</span>
            <div className="choice-row">
              <label className={`choice ${owner === "empresa" ? "on" : ""}`}><input type="radio" name="owner" value="empresa" checked={owner === "empresa"} onChange={() => setOwner("empresa")} /> Da empresa</label>
              <label className={`choice ${owner === "socio" ? "on" : ""}`}><input type="radio" name="owner" value="socio" checked={owner === "socio"} onChange={() => setOwner("socio")} /> Pessoal do sócio</label>
            </div>
            <span className="help">{owner === "socio"
              ? "A compra entra no custo da empresa e fica anotado o reembolso que a empresa deve a você. “Pagar a fatura” vira reembolsar o sócio."
              : "Compras da empresa no cartão da empresa."}</span>
          </div>
          <div className="grid grid-2" style={{ gap: 12 }}>
            <div className="field"><label htmlFor={`cd-${k}-b`}>Bandeira</label>
              <select id={`cd-${k}-b`} name="brand" defaultValue={card?.brand ?? ""}><option value="">—</option>{BRANDS.map((b) => <option key={b}>{b}</option>)}</select></div>
            <div className="field"><label htmlFor={`cd-${k}-p`}>Fatura paga pela conta</label>
              <select id={`cd-${k}-p`} name="payAccountId" defaultValue={card?.payAccountId ?? accounts.find((a) => a.name === "Banco")?.id ?? ""}>
                <option value="">—</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></div>
          </div>
          <div className="grid grid-2" style={{ gap: 12 }}>
            <div className="field"><label htmlFor={`cd-${k}-c`}>Dia de fechamento</label>
              <select id={`cd-${k}-c`} name="closingDay" value={closing} onChange={(e) => setClosing(Number(e.target.value))}>{days.map((d) => <option key={d}>{d}</option>)}</select></div>
            <div className="field"><label htmlFor={`cd-${k}-v`}>Dia de vencimento</label>
              <select id={`cd-${k}-v`} name="dueDay" defaultValue={card?.dueDay ?? 8}>{days.map((d) => <option key={d}>{d}</option>)}</select></div>
          </div>
          <div className="tip tone-green">Melhor dia para comprar: <b>dia {closing}</b>. A compra feita nesse dia só é paga na fatura seguinte.</div>
          <div><Submit className="btn btn-green">Salvar</Submit></div>
        </ActionForm>
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------- compra e estorno

function Counterparty() {
  const [names, setNames] = useState<string[]>([]);
  const list = `cpc-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  useEffect(() => { let on = true; counterpartyNamesAction("pagar").then((n) => { if (on) setNames(n); }); return () => { on = false; }; }, []);
  return (
    <div>
      <Field name="counterparty" label="Onde comprou (opcional)" list={list} autoComplete="off" placeholder="ex.: Amazon, Bambu Lab" />
      <datalist id={list}>{names.map((n) => <option key={n} value={n} />)}</datalist>
    </div>
  );
}

/** Formulário da compra (ou estorno) no cartão: valor grande, cartão, parcelas, data em um toque, categoria. */
export function CardPurchaseForm({ cards, cats, today, cardId, kind = "compra" }: {
  cards: CardLite[]; cats: readonly string[]; today: string; cardId?: string; kind?: "compra" | "estorno";
}) {
  const refund = kind === "estorno";
  const [n, setN] = useState(1);
  const [cid, setCid] = useState(cardId ?? cards[0]?.id ?? "");
  const [on, setOn] = useState(today);
  const k = `cp${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  if (cards.length === 0) return (
    <div className="empty"><h3>Nenhum cartão cadastrado</h3>
      <p className="muted">Cadastre o cartão em <Link href="/app/financeiro/contas">Contas e cartões</Link>, com o dia de fechamento e de vencimento.</p></div>
  );
  const card = cards.find((c) => c.id === cid);
  const due = card && /^\d{4}-\d{2}-\d{2}$/.test(on) ? invoiceDueFor(on, card.closingDay, card.dueDay) : null;
  return (
    <ActionForm action={cardPurchaseAction} resetOnOk onOk={() => setN(1)}>
      <input type="hidden" name="kind" value={kind} />
      <div className="field"><label htmlFor={`${k}-v`}>{refund ? "Valor devolvido" : n > 1 ? "Valor total da compra" : "Valor"}</label>
        <input id={`${k}-v`} name="amount" className={`big-money ${refund ? "tone-green" : "tone-red"}`} inputMode="decimal" placeholder="R$ 0,00" required /></div>
      <Field name="description" label="Descrição" required placeholder={refund ? "ex.: Devolução do filamento" : "ex.: Filamento, Meta Ads, Impressora"} />
      <div className="grid grid-2" style={{ gap: 12 }}>
        <div className="field"><label htmlFor={`${k}-c`}>Cartão</label>
          <select id={`${k}-c`} name="cardId" value={cid} onChange={(e) => setCid(e.target.value)}>{cards.map((c) => <option key={c.id} value={c.id}>{c.name}{c.owner === "socio" ? " (pessoal)" : ""}</option>)}</select></div>
        {!refund ? (
          <div className="field"><label htmlFor={`${k}-n`}>Parcelas</label>
            <select id={`${k}-n`} name="installments" value={n} onChange={(e) => setN(Number(e.target.value))}>
              {Array.from({ length: 24 }, (_, i) => i + 1).map((i) => <option key={i} value={i}>{i === 1 ? "À vista (1×)" : `${i}×`}</option>)}</select></div>
        ) : <div />}
      </div>
      <DateChips name="purchasedOn" label={refund ? "Data do estorno" : "Data da compra"} today={today} max={today} tone={refund ? "green" : "red"} onChange={setOn} />
      {due && <div className="tip tone-green">{refund ? "Abate" : n > 1 ? "A 1ª parcela cai" : "Cai"} na fatura que vence em <b>{due.split("-").reverse().join("/")}</b>.</div>}
      {!refund && (
        <div className="grid grid-2" style={{ gap: 12 }}>
          <div className="field"><label htmlFor={`${k}-cat`}>Categoria</label>
            <select id={`${k}-cat`} name="category" defaultValue="" required><option value="" disabled>Escolha…</option>{cats.map((c) => <option key={c}>{c}</option>)}</select></div>
          <Counterparty />
        </div>
      )}
      <Field name="notes" label="Observação (opcional)" />
      <div className="row" style={{ gap: 10 }}><Submit pendingText="Lançando…">{refund ? "Lançar estorno" : "Lançar na fatura"}</Submit>
        <span className="muted small">A janela fica aberta para a próxima.</span></div>
    </ActionForm>
  );
}

/** "Despesa no cartão" (atalho do + Novo e da fatura) e estorno. */
export function CardPurchaseDialog({ cards, cats, today, cardId, kind = "compra", trigger, triggerClass = "btn btn-ghost", autoOpen = false }: {
  cards: CardLite[]; cats: readonly string[]; today: string; cardId?: string; kind?: "compra" | "estorno";
  trigger?: string; triggerClass?: string; autoOpen?: number | false;
}) {
  const refund = kind === "estorno";
  return (
    <Modal trigger={trigger ?? (refund ? "Lançar estorno" : "+ Despesa no cartão")} triggerClass={triggerClass} autoOpen={autoOpen}
      title={refund ? "Estorno no cartão" : "Despesa no cartão"}>
      {() => <CardPurchaseForm cards={cards} cats={cats} today={today} cardId={cardId} kind={kind} />}
    </Modal>
  );
}

// ---------------------------------------------------------------- pagar a fatura

export function PayInvoiceDialog({ cardId, dueOn, open, accounts, payAccountId, today, socio, partial = false, trigger, triggerClass = "btn btn-green" }: {
  cardId: string; dueOn: string; open: string; accounts: Acc[]; payAccountId: string | null; today: string; socio: boolean;
  partial?: boolean; trigger?: string; triggerClass?: string;
}) {
  const verb = socio ? "Reembolsar o sócio" : "Pagar fatura";
  const k = `pi${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  return (
    <Modal trigger={trigger ?? `✓✓ ${verb}`} triggerClass={triggerClass} title={partial ? "Pagar parte da fatura" : `${verb}?`}>
      {() => (
        <ActionForm action={payInvoiceAction}>
          <input type="hidden" name="cardId" value={cardId} />
          <input type="hidden" name="dueOn" value={dueOn} />
          <p className="muted small" style={{ marginTop: 0 }}>Fatura que vence em {dueOn.split("-").reverse().join("/")}. O dinheiro sai da conta e vai para o cartão: não conta de novo como despesa.</p>
          <div className="field"><label htmlFor={`${k}-v`}>Valor pago</label>
            <input id={`${k}-v`} name="amount" className="big-money tone-red" inputMode="decimal" defaultValue={partial ? "" : open.replace(".", ",")} required /></div>
          <DateChips name="on" label="Quando" today={today} max={today} tone="red" />
          <div className="field"><label htmlFor={`${k}-a`}>De qual conta saiu</label>
            <select id={`${k}-a`} name="fromId" defaultValue={payAccountId ?? accounts.find((a) => a.name === "Banco")?.id}>
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></div>
          <div className="row" style={{ justifyContent: "flex-end" }}><Submit className="btn btn-pay" pendingText="Registrando…">Pagar</Submit></div>
        </ActionForm>
      )}
    </Modal>
  );
}
