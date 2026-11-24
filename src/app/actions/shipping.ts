"use server";

import { revalidatePath } from "next/cache";
import { saveShipping } from "@/server/modules/sales/shipping";
import { requireTenant } from "@/server/web/session";
import { str, toFormState, type FormState } from "@/server/web/form";

export async function saveShippingAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const t = await requireTenant();
    await saveShipping({ userId: t.userId, orgId: t.orgId, ip: t.ip },
      { envelopeItemId: str(f, "envelopeItemId"), boxItemId: str(f, "boxItemId"), envelopeMaxItems: str(f, "envelopeMaxItems") });
    revalidatePath("/app/expedicao");
    revalidatePath("/app");
    return { ok: true, message: "Expedição salva. Vale para os próximos pedidos separados.", at: Date.now() };
  } catch (e) { return toFormState(e); }
}

