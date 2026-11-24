/**
 * Idempotência para operações que podem ser repetidas (clique duplo, retentativa
 * de rede, webhook reenviado). A mesma chave + escopo devolve a resposta já
 * gravada; a mesma chave com outro conteúdo é rejeitada.
 *
 * Roda dentro da transação da operação: se a operação falhar, a chave não fica
 * gravada e uma nova tentativa é processada normalmente.
 */
import { and, eq, sql } from "drizzle-orm";
import type { Tx } from "@/server/db/client";
import { idempotencyKeys } from "@/server/db/schema";
import { DomainError } from "@/server/lib/errors";
import { sha256 } from "@/server/lib/crypto";

export function stableStringify(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(",")}]`;
  return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stableStringify((v as Record<string, unknown>)[k])}`).join(",")}}`;
}

export async function idempotent<T>(tx: Tx, orgId: string, scope: string, key: string | null | undefined,
  request: unknown, fn: () => Promise<T>): Promise<{ result: T; replayed: boolean }> {
  if (!key) return { result: await fn(), replayed: false };
  if (key.length < 8 || key.length > 120) throw new DomainError("validation", "Idempotency-Key deve ter de 8 a 120 caracteres.");
  const requestHash = sha256(stableStringify(request));
  // trava a chave para que duas requisições simultâneas não executem a operação duas vezes
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${orgId}:${scope}:${key}`}))`);
  const [prev] = await tx.select().from(idempotencyKeys)
    .where(and(eq(idempotencyKeys.orgId, orgId), eq(idempotencyKeys.scope, scope), eq(idempotencyKeys.key, key))).limit(1);
  if (prev) {
    if (prev.requestHash !== requestHash) {
      throw new DomainError("idempotency_mismatch", "Essa Idempotency-Key já foi usada com outro conteúdo.");
    }
    return { result: prev.response as T, replayed: true };
  }
  const result = await fn();
  await tx.insert(idempotencyKeys).values({ orgId, scope, key, requestHash, response: JSON.parse(JSON.stringify(result ?? null)) });
  return { result, replayed: false };
}

