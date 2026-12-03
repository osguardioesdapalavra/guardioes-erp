"use server";

import { revalidatePath } from "next/cache";
import { disconnectMelhorEnvio } from "@/server/modules/integrations/melhorenvio";
import { requireTenant } from "@/server/web/session";
import { toFormState, type FormState } from "@/server/web/form";

export async function disconnectMelhorEnvioAction(): Promise<FormState> {
  try {
    const t = await requireTenant();
    await disconnectMelhorEnvio({ userId: t.userId, orgId: t.orgId, ip: t.ip });
    revalidatePath("/app/integracoes");
    return { ok: true, message: "Melhor Envio desconectado.", at: Date.now() };
  } catch (e) { return toFormState(e); }
}
