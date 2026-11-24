import "server-only";
import { cookies } from "next/headers";
import { isDomainError } from "@/server/lib/errors";
import { resolveSession } from "@/server/modules/identity/identity";
import type { Actor } from "@/server/modules/access/context";
import { SESSION_COOKIE } from "./session";

/** Resposta JSON padrão da API v1. */
export function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });
}

export function apiError(e: unknown) {
  if (isDomainError(e)) return json({ error: { code: e.code, message: e.message, fields: e.fields } }, e.status);
  console.error("[api] erro inesperado", e);
  return json({ error: { code: "internal", message: "Erro interno." } }, 500);
}

/**
 * Autentica a chamada da API pelo cookie de sessão (mesmo site).
 * Métodos que alteram dados exigem Origin igual ao do sistema (proteção CSRF).
 * Tokens de API para integrações entram na Etapa 3.
 */
export async function apiActor(req: Request): Promise<Actor> {
  const { DomainError } = await import("@/server/lib/errors");
  if (!["GET", "HEAD"].includes(req.method)) {
    const origin = req.headers.get("origin");
    const expected = new URL(process.env.APP_URL ?? req.url).origin;
    if (!origin || origin !== expected) throw new DomainError("forbidden", "Origem não permitida.");
  }
  const s = await resolveSession((await cookies()).get(SESSION_COOKIE)?.value);
  if (!s) throw new DomainError("unauthenticated", "Sessão ausente ou expirada.");
  if (!s.activeOrgId) throw new DomainError("forbidden", "Nenhuma organização ativa na sessão.");
  const fwd = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
  return { userId: s.userId, orgId: s.activeOrgId, ip: fwd && /^[0-9a-fA-F:.]+$/.test(fwd) ? fwd : null };
}

export async function readJson(req: Request): Promise<Record<string, unknown>> {
  const { DomainError } = await import("@/server/lib/errors");
  if (!req.headers.get("content-type")?.includes("application/json")) {
    throw new DomainError("validation", "Envie o corpo como application/json.");
  }
  const text = await req.text();
  if (text.length > 100_000) throw new DomainError("validation", "Corpo grande demais.");
  try { const v = JSON.parse(text); if (v && typeof v === "object" && !Array.isArray(v)) return v; } catch { /* abaixo */ }
  throw new DomainError("validation", "JSON inválido.");
}

