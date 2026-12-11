"use client";

import { useState } from "react";
import { recoveryWhatsappAction, registerContactAction } from "@/app/actions/recovery";
import { archiveCheckoutAction } from "@/app/actions/site";
import { ActionForm, Submit } from "@/app/ui/forms";
import { toast } from "@/app/ui/toast";

/** Abre o WhatsApp com a mensagem pronta (link do site com o kit e o cupom, nunca o link antigo do Mercado Pago). */
export function RecoveryWhats({ id, disabled }: { id: string; disabled?: string | null }) {
  const [busy, setBusy] = useState(false);
  return (
    <button type="button" className="btn btn-sm btn-whats" disabled={busy || !!disabled} title={disabled ?? "Abrir o WhatsApp com a mensagem pronta"}
      onClick={async () => {
        const w = window.open("about:blank", "_blank");
        setBusy(true);
        try {
          const r = await safe(() => recoveryWhatsappAction(id));
          if (!r.url) { w?.close(); toast(r.error ?? "Não deu para montar a mensagem.", "error"); return; }
          if (w) w.location.href = r.url; else window.location.href = r.url;
        } finally { setBusy(false); }
      }}>
      {busy ? "Abrindo…" : "WhatsApp"}
    </button>
  );
}

/** Registrar o contato (e o resultado). Pagamento depois disso conta como Recuperado. */
export function ContactForm({ id, result }: { id: string; result: string | null }) {
  return (
    <ActionForm action={registerContactAction} className="row" style={{ gap: 6, flexWrap: "nowrap" }}>
      <input type="hidden" name="id" value={id} />
      <label className="sr-only" htmlFor={`r-${id}`}>Resultado do contato</label>
      <select id={`r-${id}`} name="result" defaultValue={result ?? ""} style={{ minHeight: 32, padding: "4px 8px", width: "auto" }}>
        <option value="">Contatado</option>
        <option value="vai_pagar">Vai pagar</option>
        <option value="sem_resposta">Sem resposta</option>
        <option value="desistiu">Desistiu</option>
      </select>
      <Submit className="btn btn-ghost btn-sm" pendingText="…">Registrar</Submit>
    </ActionForm>
  );
}


/** Arquivar (teste, abandonado sem interesse): some das listas aqui e fica arquivado também no /pedidos do site. */
export function ArchiveButton({ id, archived }: { id: string; archived: boolean }) {
  return (
    <ActionForm action={archiveCheckoutAction} className="row" confirm={archived ? undefined : "Arquivar este pedido (aqui e no site)?"}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="on" value={archived ? "0" : "1"} />
      <Submit className="btn btn-ghost btn-sm" pendingText="…">{archived ? "Desarquivar" : "Arquivar"}</Submit>
    </ActionForm>
  );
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
