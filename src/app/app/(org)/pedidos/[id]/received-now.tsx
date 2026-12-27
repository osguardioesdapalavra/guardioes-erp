"use client";

import { useState } from "react";

/** No acerto: o vendido fica a receber ou entrou na hora (e de que forma). */
export function ReceivedNow({ methods, paymentDays, id }: { methods: readonly string[]; paymentDays: number; id: string }) {
  const [now, setNow] = useState(false);
  return (
    <div className="field">
      <span className="label">O que foi vendido</span>
      <div className="choice-row" role="radiogroup" aria-label="Recebimento do vendido">
        <label className={`choice ${!now ? "on" : ""}`}><input type="radio" name="recvRadio" checked={!now} onChange={() => setNow(false)} /> Fica a receber</label>
        <label className={`choice ${now ? "on" : ""}`}><input type="radio" name="recvRadio" checked={now} onChange={() => setNow(true)} /> Recebi na hora</label>
      </div>
      {now && <input type="hidden" name="paidNow" value="on" />}
      {now ? (
        <div className="field" style={{ maxWidth: 260, marginTop: 10 }}><label htmlFor={`pm-${id}`}>Forma</label>
          <select id={`pm-${id}`} name="paymentMethod" defaultValue="pix">{methods.map((m) => <option key={m} value={m}>{m}</option>)}</select></div>
      ) : <span className="help">{paymentDays ? `Vira um a receber com vencimento em ${paymentDays} dias.` : "Vira um a receber para hoje."}</span>}
    </div>
  );
}
