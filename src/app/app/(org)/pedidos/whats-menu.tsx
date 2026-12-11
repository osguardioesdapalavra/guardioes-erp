"use client";

import { useState } from "react";
import { orderWhatsappAction } from "@/app/actions/recovery";
import { toast } from "@/app/ui/toast";

/**
 * Botão verde de WhatsApp do pedido. Clique: mensagem padrão da situação. ▾: as outras mensagens possíveis.
 * Depois do envio grava no histórico e mostra "✓ enviado hoje 14:32" (pode reenviar).
 */
export function WhatsMenu({ orderId, options, disabled, last }: {
  orderId: string; options: { key: string; label: string }[]; disabled?: string | null; last?: { at: string; note: string } | null;
}) {
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [sent, setSent] = useState(last ?? null);
  const send = async (key?: string) => {
    const w = window.open("about:blank", "_blank");   // abre já no clique (senão o navegador bloqueia)
    setBusy(true); setOpen(false);
    try {
      const r = await safe(() => orderWhatsappAction(orderId, key));
      if (!r.url) { w?.close(); toast(r.error ?? "Não deu para montar a mensagem.", "error"); return; }
      if (w) w.location.href = r.url; else window.location.href = r.url;
      setSent({ at: r.at!, note: `WhatsApp: ${r.label}` });
    } finally { setBusy(false); }
  };
  const when = sent ? fmtWhen(sent.at) : null;
  if (disabled) return <span className="whats"><button type="button" className="btn btn-sm btn-whats" disabled title={disabled}>WhatsApp</button><span className="whats-sub">{disabled}</span></span>;
  return (
    <span className="whats">
      <span className="whats-btns">
        <button type="button" className="btn btn-sm btn-whats" disabled={busy} onClick={() => send(options[0].key)}
          title={`Enviar: ${options[0].label}`}>{busy ? "Abrindo…" : "WhatsApp"}</button>
        {options.length > 1 && (
          <button type="button" className="btn btn-sm btn-whats btn-whats-more" aria-expanded={open} aria-label="Outras mensagens"
            onClick={() => setOpen((v) => !v)}>▾</button>
        )}
      </span>
      {open && (
        <span className="whats-menu" role="menu">
          {options.map((o, i) => (
            <button key={o.key} type="button" role="menuitem" onClick={() => send(o.key)}>{o.label}{i === 0 && <span className="muted"> · padrão</span>}</button>
          ))}
        </span>
      )}
      {!open && <span className="whats-sub" title={sent?.note}>{when ? `✓ ${sent!.note.replace(/^WhatsApp: /, "")} · ${when}` : options[0].label}</span>}
    </span>
  );
}

function fmtWhen(iso: string) {
  const d = new Date(iso), now = new Date();
  const hm = d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });
  const day = (x: Date) => x.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
  if (day(d) === day(now)) return `enviado hoje ${hm}`;
  return `enviado ${d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", timeZone: "America/Sao_Paulo" })} ${hm}`;
}

/**
 * Se a página foi aberta antes de uma atualização do ERP, o botão perde a ligação com o servidor ("Failed to find Server Action").
 * Aí fecha a aba em branco, avisa e recarrega a página sozinho, em vez de deixar a aba vazia.
 */
async function safe<T extends { error?: string }>(fn: () => Promise<T>): Promise<T> {
  try { return await fn(); }
  catch {
    setTimeout(() => window.location.reload(), 1200);
    return { error: "O ERP foi atualizado. Recarregando a página: clique de novo em seguida." } as T;
  }
}
