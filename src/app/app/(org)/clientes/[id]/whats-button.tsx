"use client";

import { useState } from "react";
import { portalWhatsappAction } from "@/app/actions/portal";
import { toast } from "@/app/ui/toast";

/**
 * Abre o WhatsApp (Web no computador, app no celular) com a mensagem de acesso pronta para o número do cliente.
 * A aba abre no clique e recebe o endereço depois (senão o navegador bloqueia a janela).
 */
export function WhatsButton({ customerId, portalUserId, disabled }: { customerId: string; portalUserId: string; disabled?: string | null }) {
  const [busy, setBusy] = useState(false);
  return (
    <button type="button" className="btn btn-ghost btn-sm" disabled={busy || !!disabled} title={disabled ?? "Abrir o WhatsApp com a mensagem de acesso pronta"}
      onClick={async () => {
        const w = window.open("about:blank", "_blank");
        setBusy(true);
        try {
          const r = await portalWhatsappAction(customerId, portalUserId);
          if (!r.phone || !r.text) { w?.close(); toast(r.error ?? "Não deu para montar a mensagem.", "error"); return; }
          const mobile = /Android|iPhone|iPad/i.test(navigator.userAgent);
          const url = mobile ? `https://api.whatsapp.com/send?phone=${r.phone}&text=${encodeURIComponent(r.text)}`
            : `https://web.whatsapp.com/send?phone=${r.phone}&text=${encodeURIComponent(r.text)}`;
          if (w) w.location.href = url; else window.location.href = url;
        } finally { setBusy(false); }
      }}>
      {busy ? "Abrindo…" : "WhatsApp"}
    </button>
  );
}
