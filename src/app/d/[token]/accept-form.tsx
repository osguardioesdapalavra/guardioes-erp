"use client";

import { acceptDocumentAction } from "@/app/actions/documents";
import { ActionForm, Field, Submit } from "@/app/ui/forms";

const LABEL: Record<string, string> = {
  pedido: "Li o pedido e confirmo a compra nessas condições.",
  termo: "Li o termo de consignação e estou de acordo.",
  romaneio: "Conferi e recebi a mercadoria listada.",
  acerto: "Conferi o acerto e estou de acordo com os valores.",
};

export function AcceptForm({ token, kind }: { token: string; kind: string }) {
  return (
    <ActionForm action={acceptDocumentAction} inline className="form doc-accept no-print">
      <input type="hidden" name="token" value={token} />
      <h2>Confirmar</h2>
      <div className="grid grid-2">
        <Field name="name" label="Seu nome completo" required autoComplete="name" />
        <Field name="doc" label="CPF ou cargo (opcional)" />
      </div>
      <label className="row" style={{ gap: 8, alignItems: "flex-start" }}>
        <input type="checkbox" name="agree" style={{ width: 20, height: 20, marginTop: 2 }} /> <span>{LABEL[kind] ?? "Estou de acordo."}</span>
      </label>
      <Submit pendingText="Registrando…">Estou de acordo</Submit>
    </ActionForm>
  );
}
