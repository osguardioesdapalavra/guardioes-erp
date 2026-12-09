"use client";

import { useState } from "react";
import { recoveryWhatsappAction, registerContactAction, saveTemplateAction } from "@/app/actions/recovery";
import { archiveCheckoutAction } from "@/app/actions/site";
import { ActionForm, Submit } from "@/app/ui/forms";
import { toast } from "@/app/ui/toast";

/** Abre o WhatsApp com a mensagem pronta (link do site com o kit e o cupom, nunca o link antigo do Mercado Pago). */
export function RecoveryWhats({ id, disabled }: { id: string; disabled?: string | null }) {
  const [busy, setBusy] = useState(false);
  return (
    <button type="button" className="btn btn-primary btn-sm" disabled={busy || !!disabled} title={disabled ?? "Abrir o WhatsApp com a mensagem pronta"}
      onClick={async () => {
        const w = window.open("about:blank", "_blank");
        setBusy(true);
        try {
          const r = await recoveryWhatsappAction(id);
          if (!r.phone || !r.text) { w?.close(); toast(r.error ?? "Não deu para montar a mensagem.", "error"); return; }
          const mobile = /Android|iPhone|iPad/i.test(navigator.userAgent);
          const url = mobile ? `https://wa.me/${r.phone}?text=${encodeURIComponent(r.text)}`
            : `https://web.whatsapp.com/send?phone=${r.phone}&text=${encodeURIComponent(r.text)}`;
          if (w) w.location.href = url; else window.location.href = url;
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

export function TemplateForm({ k, label, body }: { k: string; label: string; body: string }) {
  return (
    <ActionForm action={saveTemplateAction} stayOpen>
      <input type="hidden" name="key" value={k} />
      <label htmlFor={`t-${k}`}><b>{label}</b></label>
      <textarea id={`t-${k}`} name="body" defaultValue={body} rows={4} maxLength={2000} />
      <div className="row" style={{ justifyContent: "flex-end" }}><Submit className="btn btn-ghost btn-sm">Salvar mensagem</Submit></div>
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
