"use server";

import { revalidatePath } from "next/cache";
import { can } from "@/server/modules/access/context";
import { origemMetrics, testOrigemConnection } from "@/server/modules/insights/origem";
import { requireTenant } from "@/server/web/session";
import { str, type FormState } from "@/server/web/form";

export async function refreshOrigemAction(_: FormState, f: FormData): Promise<FormState> {
  const t = await requireTenant();
  const r = await origemMetrics(t, Number(str(f, "dias")) || 30, { force: true });
  revalidatePath("/app/origem");
  return r.error ? { error: `${r.error}${r.data ? " Mostrando os últimos números guardados." : ""}`, at: Date.now() } : { ok: true, message: "Números atualizados.", at: Date.now() };
}

/** Só para quem administra integrações: chamada assinada (espera 200) e de propósito errada (espera 401). Não mostra a chave. */
export async function testOrigemAction(): Promise<FormState> {
  const t = await requireTenant();
  if (!can(t, "integrations.manage")) return { error: "Sem permissão.", at: Date.now() };
  const r = await testOrigemConnection();
  const okAll = r.signed === 200 && r.wrong === 401;
  const msg = `Assinada: ${r.signed || "sem resposta"} ${r.signed === 200 ? "✓" : "✗"} · Assinatura errada: ${r.wrong || "sem resposta"} ${r.wrong === 401 ? "✓ (recusada, como deve)" : "✗"}`;
  return okAll ? { ok: true, message: msg, at: Date.now() } : { error: `${msg}${r.error ? ` · ${r.error}` : ""}`, at: Date.now() };
}
