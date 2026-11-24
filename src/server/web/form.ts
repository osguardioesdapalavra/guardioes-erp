import { isDomainError } from "@/server/lib/errors";

export type FormState = { ok?: boolean; message?: string; error?: string; fields?: Record<string, string>; at?: number } | undefined;

/** Converte erros de domínio em estado de formulário; erros inesperados são registrados e escondidos. */
export function toFormState(e: unknown): FormState {
  if (isDomainError(e)) return { error: e.message, fields: e.fields, at: Date.now() };
  // redirect() do Next lança um erro especial que precisa seguir adiante
  if (e && typeof e === "object" && "digest" in e && String((e as { digest: unknown }).digest).startsWith("NEXT_")) throw e;
  console.error("[erro inesperado]", e);
  return { error: "Algo deu errado do nosso lado. Tente de novo; se persistir, avise o suporte.", at: Date.now() };
}

export const str = (f: FormData, k: string) => {
  const v = f.get(k);
  return typeof v === "string" ? v : "";
};

