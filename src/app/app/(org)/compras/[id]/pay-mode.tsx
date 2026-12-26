"use client";

import Link from "next/link";
import { useState } from "react";
import { invoiceDueFor } from "@/server/modules/finance/card-dates";

type Card = { id: string; name: string; owner: string | null; closingDay: number; dueDay: number };

/**
 * Como a nota foi paga: Conta (cada parcela com "Foi paga") ou Cartão de crédito (vai para a fatura).
 * O frete do CT-e, se houver, continua na tabela de parcelas.
 */
export function PayMode({ cards, purchasedOn, total, children }: { cards: Card[]; purchasedOn: string; total: string; children: React.ReactNode }) {
  const [mode, setMode] = useState<"conta" | "cartao">("conta");
  const [cardId, setCardId] = useState(cards[0]?.id ?? "");
  const [n, setN] = useState(1);
  const card = cards.find((c) => c.id === cardId);
  const due = card ? invoiceDueFor(purchasedOn, card.closingDay, card.dueDay) : null;
  const br = (d: string) => d.split("-").reverse().join("/");
  return (
    <div>
      <input type="hidden" name="payMode" value={mode} />
      <div className="choice-row" role="radiogroup" aria-label="Como foi pago" style={{ maxWidth: 520, marginBottom: 12 }}>
        <label className={`choice ${mode === "conta" ? "on" : ""}`}><input type="radio" name="payModeRadio" checked={mode === "conta"} onChange={() => setMode("conta")} /> Conta</label>
        <label className={`choice ${mode === "cartao" ? "on" : ""}`}><input type="radio" name="payModeRadio" checked={mode === "cartao"} onChange={() => setMode("cartao")} /> Cartão de crédito</label>
      </div>
      {mode === "conta" ? children : cards.length === 0 ? (
        <p className="muted">Nenhum cartão cadastrado. Cadastre em <Link href="/app/financeiro/contas">Contas e cartões</Link> e volte aqui.</p>
      ) : (
        <div style={{ maxWidth: 620 }}>
          <div className="grid grid-2" style={{ gap: 12 }}>
            <div className="field"><label htmlFor="pm-card">Cartão</label>
              <select id="pm-card" name="cardId" value={cardId} onChange={(e) => setCardId(e.target.value)}>
                {cards.map((c) => <option key={c.id} value={c.id}>{c.name}{c.owner === "socio" ? " (pessoal)" : ""}</option>)}</select></div>
            <div className="field"><label htmlFor="pm-n">Parcelas</label>
              <select id="pm-n" name="cardInstallments" value={n} onChange={(e) => setN(Number(e.target.value))}>
                {Array.from({ length: 24 }, (_, i) => i + 1).map((i) => <option key={i} value={i}>{i === 1 ? "À vista (1×)" : `${i}×`}</option>)}</select></div>
          </div>
          {due && <div className="tip tone-green">{n > 1 ? `${n}× de cerca de ${(Number(total) / n).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}, ` : ""}
            a primeira cai na fatura que vence em <b>{br(due)}</b>. Não precisa marcar como paga: quem paga é a fatura.</div>}
        </div>
      )}
    </div>
  );
}
