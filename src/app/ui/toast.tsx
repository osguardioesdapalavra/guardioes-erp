"use client";

import { useEffect, useState } from "react";

/**
 * Aviso flutuante de sucesso ("Bandeja #9 lançada…"): aparece no canto, some sozinho e pode ser fechado.
 * Qualquer componente chama toast(texto); o <Toaster /> do layout mostra.
 */
type Toast = { id: number; text: string; kind: "ok" | "error" };
const EVENT = "erp:toast";
let seq = 0;

export function toast(text: string, kind: Toast["kind"] = "ok") {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<Toast>(EVENT, { detail: { id: ++seq, text, kind } }));
}

export function Toaster() {
  const [list, setList] = useState<Toast[]>([]);
  useEffect(() => {
    const on = (e: Event) => {
      const t = (e as CustomEvent<Toast>).detail;
      setList((l) => [...l.slice(-2), t]);
      // texto longo fica mais tempo na tela
      setTimeout(() => setList((l) => l.filter((x) => x.id !== t.id)), Math.min(12000, 4000 + t.text.length * 50));
    };
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);
  return (
    <div className="toasts" aria-live="polite" role="status">
      {list.map((t) => (
        <div key={t.id} className={`toast toast-${t.kind}`}>
          <span className="toast-ic" aria-hidden>{t.kind === "ok" ? "✓" : "!"}</span>
          <span className="toast-tx">{t.text}</span>
          <button type="button" className="toast-x" aria-label="Fechar aviso" onClick={() => setList((l) => l.filter((x) => x.id !== t.id))}>×</button>
        </div>))}
    </div>
  );
}
