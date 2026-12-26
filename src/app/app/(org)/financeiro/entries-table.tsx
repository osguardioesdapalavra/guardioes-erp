"use client";

import Link from "next/link";
import { useState } from "react";
import { entryOpAction, settleAction } from "@/app/actions/finance";
import { ActionForm, Submit } from "@/app/ui/forms";
import { EditEntryDialog, type EntryRowData } from "./entry-forms";
import { PayDialog } from "./pay-dialog";

type Acc = { id: string; name: string };

const brl = (cents: bigint) => (Number(cents) / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const ddmm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);
const cents = (v: string) => BigInt(Math.round(Number(v) * 100));

function Situation({ r, today }: { r: EntryRowData; today: string }) {
  if (r.card_due_on) return <span className="inv-badge" title={`No cartão ${r.account_name ?? ""}`}>{r.direction === "receber" ? "Estorno" : "Cartão"} · fatura {ddmm(r.card_due_on)}</span>;
  if (r.status === "liquidado") return <span className="badge ok">{r.direction === "pagar" ? "Pago" : "Recebido"}</span>;
  if (r.due_on < today) { const n = daysBetween(r.due_on, today); return <span className="badge danger">Vencido há {n} dia{n > 1 ? "s" : ""}</span>; }
  if (r.due_on === today) return <span className="badge warn">Vence hoje</span>;
  return <span className="badge info">A vencer</span>;
}

/** Lista de lançamentos: ação principal na linha (Pagar/Receber), resto no menu "⋯"; marcar várias abre a barra de baixa em lote. */
export function EntriesTable({ rows, today, accounts, cats, forms, manage }: {
  rows: EntryRowData[]; today: string; accounts: Acc[]; cats: { receber: readonly string[]; pagar: readonly string[] };
  forms: readonly string[]; manage: boolean;
}) {
  const [sel, setSel] = useState<Set<string>>(new Set());
  const open = rows.filter((r) => r.status === "aberto");
  const toggle = (id: string) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const allOpen = open.length > 0 && open.every((r) => sel.has(r.id));
  const picked = rows.filter((r) => sel.has(r.id));
  const pickedNet = picked.reduce((a, r) => a + (r.direction === "receber" ? 1n : -1n) * BigInt(r.value), 0n);
  return (
    <>
      <div className="table-wrap"><table className="fin-table">
        <thead><tr>
          {manage && <th style={{ width: 34 }}><input type="checkbox" aria-label="Marcar todos em aberto" checked={allOpen} disabled={!open.length}
            onChange={() => setSel(allOpen ? new Set() : new Set(open.map((r) => r.id)))} /></th>}
          <th>Data</th><th>Descrição</th><th>Conta</th><th className="num">Valor</th><th>Situação</th>{manage && <th><span className="sr-only">Ações</span></th>}
        </tr></thead>
        <tbody>{rows.map((r) => {
          const fee = cents(r.fee);
          const link = r.order_id ? `/app/pedidos/${r.order_id}` : r.purchase_id ? `/app/compras/${r.purchase_id}` : null;
          return (
            <tr key={r.id} className={sel.has(r.id) ? "selected" : undefined}>
              {manage && <td className="c-ck">{r.status === "aberto" && <input type="checkbox" checked={sel.has(r.id)} onChange={() => toggle(r.id)} aria-label={`Marcar ${r.description}`} />}</td>}
              <td className="nowrap c-date">{r.status === "liquidado" ? <>{ddmm(r.settled_on!)}<div className="muted small">venc. {ddmm(r.due_on)}</div></>
                : <>{ddmm(r.due_on)}<div className="muted small">{r.due_on.slice(0, 4) !== today.slice(0, 4) ? r.due_on.slice(0, 4) : "vencimento"}</div></>}</td>
              <td className="c-desc">{link ? <Link href={link}>{r.description}</Link> : r.description}
                <div className="muted small">{r.category}{r.counterparty ? ` · ${r.counterparty}` : ""}</div></td>
              <td className="c-acc">{r.account_name ?? <span className="muted">—</span>}
                {(r.payment_method || r.payment_detail) && <div className="muted small">{[r.payment_method, r.payment_detail].filter(Boolean).join(" · ")}</div>}</td>
              <td className="num money c-val" style={{ color: r.direction === "pagar" ? "var(--danger)" : "var(--ok)" }}>
                {r.direction === "pagar" ? "− " : "+ "}{brl(BigInt(r.value))}
                {fee > 0n && <div className="muted small">{r.direction === "receber" ? `bruto ${brl(cents(r.amount))} · tarifa ${brl(fee)}` : `juros ${brl(fee)}`}</div>}</td>
              <td className="c-st"><Situation r={r} today={today} /></td>
              {manage && <td className="nowrap c-act"><div className="row" style={{ gap: 6, flexWrap: "nowrap", justifyContent: "flex-end" }}>
                {r.status === "aberto" && <PayDialog id={r.id} direction={r.direction} description={r.description} today={today}
                  amount={(Number(r.value) / 100).toFixed(2)} amountLabel={brl(BigInt(r.value))} accounts={accounts} defaultAccountId={r.account_id} forms={forms} />}
                <details className="row-menu">
                  <summary aria-label={`Mais ações: ${r.description}`}>⋯</summary>
                  <div className="menu-pop">
                    <EditEntryDialog r={r} accounts={accounts} cats={cats} forms={forms} today={today} />
                    {r.status === "liquidado" && !r.card_due_on && <ActionForm action={entryOpAction} className="" confirm="Desfazer a baixa? O lançamento volta para em aberto.">
                      <input type="hidden" name="id" value={r.id} /><input type="hidden" name="op" value="reopen" />
                      <Submit className="menu-item" pendingText="…">Desfazer baixa</Submit></ActionForm>}
                    {!r.order_id && !r.purchase_id && <ActionForm action={entryOpAction} className="" confirm="Cancelar este lançamento?">
                      <input type="hidden" name="id" value={r.id} /><input type="hidden" name="op" value="cancel" />
                      <Submit className="menu-item danger" pendingText="…">Cancelar lançamento</Submit></ActionForm>}
                    {(r.order_id || r.purchase_id) && <span className="muted small menu-note">Veio de {r.order_id ? "um pedido" : "uma compra"}: para cancelar, cancele lá.</span>}
                  </div>
                </details>
              </div></td>}
            </tr>
          );
        })}</tbody>
      </table></div>

      {manage && picked.length > 0 && (
        <div className="bulk-bar" role="region" aria-label="Baixa em lote">
          <ActionForm action={settleAction} className="bulk-form" onOk={() => setSel(new Set())}>
            {picked.map((r) => <input key={r.id} type="hidden" name="ids" value={r.id} />)}
            <b>{picked.length} marcado(s) · {pickedNet < 0n ? "− " : ""}{brl(pickedNet < 0n ? -pickedNet : pickedNet)}</b>
            <label className="sr-only" htmlFor="bk-on">Data</label>
            <input id="bk-on" name="settledOn" type="date" defaultValue={today} max={today} />
            <label className="sr-only" htmlFor="bk-acc">Conta</label>
            <select id="bk-acc" name="accountId" defaultValue={accounts.find((a) => a.name === "Banco")?.id}>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
            <label className="sr-only" htmlFor="bk-m">Forma</label>
            <select id="bk-m" name="paymentMethod" defaultValue=""><option value="">Forma…</option>{forms.map((f) => <option key={f}>{f}</option>)}</select>
            <Submit pendingText="Baixando…">Dar baixa nos marcados</Submit>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSel(new Set())}>Limpar</button>
          </ActionForm>
        </div>
      )}
    </>
  );
}
