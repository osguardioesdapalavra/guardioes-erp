"use client";

import { useState } from "react";
import { orderWhatsappAction } from "@/app/actions/recovery";
import { toast } from "@/app/ui/toast";

/** WhatsApp com a mensagem pronta pela situação do pedido (pago ou enviado com rastreio). Textos em Recuperar vendas › Mensagens. */
export function OrderWhats({ id }: { id: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <button type="button" className="btn btn-ghost btn-sm" disabled={busy} title="Abrir o WhatsApp com a mensagem pronta"
      onClick={async () => {
        const w = window.open("about:blank", "_blank");
        setBusy(true);
        try {
          const r = await orderWhatsappAction(id);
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
