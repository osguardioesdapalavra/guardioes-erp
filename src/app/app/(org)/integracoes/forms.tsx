"use client";

import { disconnectMelhorEnvioAction } from "@/app/actions/integrations";
import { ActionForm, Submit } from "@/app/ui/forms";

export function DisconnectButton() {
  return (
    <ActionForm action={disconnectMelhorEnvioAction} confirm="Desconectar o Melhor Envio? O ERP para de gerar etiquetas até você conectar de novo." className="inline">
      <Submit className="btn btn-ghost" pendingText="Desconectando…">Desconectar</Submit>
    </ActionForm>
  );
}
