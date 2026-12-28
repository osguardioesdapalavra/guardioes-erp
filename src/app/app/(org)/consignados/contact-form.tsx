"use client";

import { useState } from "react";
import { recordContactAction } from "@/app/actions/consignment";
import { ActionForm, Submit } from "@/app/ui/forms";
import { DateChips } from "@/app/ui/date-chips";
import { Modal } from "@/app/ui/modal";

const KINDS = [["ligacao", "Ligação"], ["whatsapp", "WhatsApp"], ["visita", "Visita"], ["outro", "Outro"]] as const;
const plus = (iso: string, n: number) => { const d = new Date(`${iso}T12:00:00`); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };

/** Anotar ligação, WhatsApp ou visita, e quando falar de novo. */
export function ContactDialog({ customerId, name, today, trigger = "Anotar contato" }: { customerId: string; name: string; today: string; trigger?: string }) {
  return (
    <Modal trigger={trigger} triggerClass="btn btn-ghost btn-sm" title={`Contato · ${name}`} size="md">
      {(close) => <ContactForm customerId={customerId} today={today} onDone={close} />}
    </Modal>
  );
}

function ContactForm({ customerId, today, onDone }: { customerId: string; today: string; onDone: () => void }) {
  const [kind, setKind] = useState<string>("ligacao");
  const [next, setNext] = useState(plus(today, 15));
  return (
    <ActionForm action={recordContactAction} onOk={onDone}>
      <input type="hidden" name="customerId" value={customerId} />
      <input type="hidden" name="kind" value={kind} />
      <div className="field"><span className="label-like">Como foi</span>
        <div className="choice-row" role="radiogroup" aria-label="Como foi">
          {KINDS.map(([v, l]) => <label key={v} className={`choice ${kind === v ? "on" : ""}`}><input type="radio" name="kindPick" checked={kind === v} onChange={() => setKind(v)} /> {l}</label>)}
        </div></div>
      <DateChips name="contactedOn" label="Quando" today={today} max={today} />
      <div className="field"><label htmlFor={`nt-${customerId}`}>O que ficou combinado</label>
        <textarea id={`nt-${customerId}`} name="note" rows={3} maxLength={1000} placeholder="Ex.: vendeu bem o Leão, pediu reposição de 20; acerto dia 10." /></div>
      <div className="field"><label htmlFor={`nx-${customerId}`}>Próximo contato</label>
        <div className="row" style={{ gap: 6, flexWrap: "wrap", alignItems: "center" }}>
          <input id={`nx-${customerId}`} type="date" name="nextOn" value={next} min={today} onChange={(e) => setNext(e.target.value)} />
          {[7, 15, 30].map((n) => <button key={n} type="button" className="btn btn-ghost btn-sm" onClick={() => setNext(plus(today, n))}>{n} dias</button>)}
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setNext("")}>sem data</button>
        </div></div>
      <div><Submit>Anotar</Submit></div>
    </ActionForm>
  );
}
