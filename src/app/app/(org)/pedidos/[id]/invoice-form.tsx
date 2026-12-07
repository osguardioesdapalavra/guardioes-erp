"use client";

import { useState } from "react";
import { invoiceOrderAction } from "@/app/actions/sales";
import { ActionForm, Field, Submit } from "@/app/ui/forms";

const plus = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** Faturar: número da nota (emitida no Asaas), data da nota e vencimento (data + prazo combinado, editável). */
export function InvoiceForm({ orderId, today, days, initial }: {
  orderId: string; today: string; days: number; initial?: { number: string; on: string; due: string | null } | null;
}) {
  const [on, setOn] = useState(initial?.on ?? today);
  const [due, setDue] = useState(initial?.due ?? plus(today, days));
  return (
    <ActionForm action={invoiceOrderAction}>
      <input type="hidden" name="id" value={orderId} />
      <Field name="invoiceNumber" label="Número da nota fiscal" required defaultValue={initial?.number ?? ""} placeholder="Ex.: 123" />
      <Field name="invoicedOn" label="Data da nota" type="date" required value={on} max={today}
        onChange={(e) => { setOn(e.target.value); if (e.target.value) setDue(plus(e.target.value, days)); }} />
      <Field name="dueOn" label="Vencimento do boleto" type="date" required value={due} onChange={(e) => setDue(e.target.value)}
        help={`Prazo combinado: ${days} dias após a nota. Vira a receber no Financeiro.`} />
      <div><Submit>{initial ? "Salvar correção" : "Faturar"}</Submit></div>
    </ActionForm>
  );
}
