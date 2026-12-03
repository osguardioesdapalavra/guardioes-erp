/**
 * Melhor Envio (frete, etiqueta, rastreio) · conexão OAuth2 da empresa.
 *
 * Fluxo: "Conectar" → melhorenvio.com.br/oauth/authorize → volta em /api/integracoes/melhorenvio/callback com ?code
 * → trocamos por access_token + refresh_token (cifrados no banco) → toda chamada usa meFetch, que renova o token
 * sozinho quando falta pouco para vencer. Toda requisição leva o User-Agent com o e-mail técnico (exigência do ME).
 *
 * Variáveis (Netlify): MELHORENVIO_CLIENT_ID, MELHORENVIO_CLIENT_SECRET; para testes MELHORENVIO_ENV=sandbox com
 * MELHORENVIO_SANDBOX_CLIENT_ID / MELHORENVIO_SANDBOX_CLIENT_SECRET.
 */
import { eq } from "drizzle-orm";
import type { Tx } from "@/server/db/client";
import { integrations } from "@/server/db/schema";
import { DomainError } from "@/server/lib/errors";
import { open, seal } from "@/server/lib/secretbox";
import { audit } from "@/server/modules/audit/audit";
import { runAs, type Actor, type TenantCtx } from "@/server/modules/access/context";

export const ME_SCOPES = [
  "users-read", "companies-read", "cart-read", "cart-write", "orders-read", "purchases-read", "transactions-read",
  "shipping-calculate", "shipping-checkout", "shipping-generate", "shipping-preview", "shipping-print", "shipping-share",
  "shipping-tracking", "shipping-cancel", "shipping-companies",
];
export const ME_STATE_COOKIE = "me_oauth_state";
const UA = "ERP Guardioes (osguardioesdapalavraoficial@gmail.com)";
const RENEW_BEFORE_MS = 3 * 24 * 3600_000;

export type MeEnv = "producao" | "sandbox";
export function meConfig() {
  const env: MeEnv = process.env.MELHORENVIO_ENV === "sandbox" ? "sandbox" : "producao";
  const sb = env === "sandbox";
  const clientId = (sb ? process.env.MELHORENVIO_SANDBOX_CLIENT_ID : process.env.MELHORENVIO_CLIENT_ID) ?? "";
  const clientSecret = (sb ? process.env.MELHORENVIO_SANDBOX_CLIENT_SECRET : process.env.MELHORENVIO_CLIENT_SECRET) ?? "";
  const app = (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
  return {
    env, clientId, clientSecret, configured: !!(clientId && clientSecret),
    base: sb ? "https://sandbox.melhorenvio.com.br" : "https://melhorenvio.com.br",
    redirectUri: `${app}/api/integracoes/melhorenvio/callback`,
  };
}

export function authorizeUrl(state: string) {
  const c = meConfig();
  if (!c.configured) throw new DomainError("invalid_state", "Faltam MELHORENVIO_CLIENT_ID e MELHORENVIO_CLIENT_SECRET na Netlify do ERP.");
  const q = new URLSearchParams({ client_id: c.clientId, redirect_uri: c.redirectUri, response_type: "code", state, scope: ME_SCOPES.join(" ") });
  return `${c.base}/oauth/authorize?${q}`;
}

type TokenResp = { access_token: string; refresh_token?: string; expires_in?: number };

async function tokenCall(body: Record<string, string>, fetcher: typeof fetch): Promise<TokenResp> {
  const c = meConfig();
  const r = await fetcher(`${c.base}/oauth/token`, {
    method: "POST", headers: { "content-type": "application/json", accept: "application/json", "user-agent": UA },
    body: JSON.stringify({ client_id: c.clientId, client_secret: c.clientSecret, ...body }), signal: AbortSignal.timeout(20_000),
  });
  const j = await r.json().catch(() => ({})) as Partial<TokenResp> & { error?: string; message?: string; hint?: string };
  if (!r.ok || !j.access_token) {
    throw new DomainError("invalid_state", `O Melhor Envio recusou a autorização (${j.message ?? j.error ?? r.status}${j.hint ? `: ${j.hint}` : ""}).`);
  }
  return j as TokenResp;
}

async function apiCall<T>(token: string, path: string, init: RequestInit, fetcher: typeof fetch): Promise<T> {
  const c = meConfig();
  const r = await fetcher(`${c.base}${path}`, {
    ...init, headers: { accept: "application/json", "content-type": "application/json", "user-agent": UA, authorization: `Bearer ${token}`, ...init.headers },
    signal: AbortSignal.timeout(30_000),
  });
  const text = await r.text();
  let j: unknown = null;
  try { j = text ? JSON.parse(text) : null; } catch { j = text; }
  if (r.status === 401) throw new DomainError("invalid_state", "O Melhor Envio não aceitou o acesso: clique em Reconectar em Configurações › Integrações.");
  if (!r.ok) {
    const o = (j ?? {}) as { message?: string; error?: string; errors?: Record<string, string[]> };
    const det = o.errors ? Object.values(o.errors).flat().join(" ") : "";
    throw new DomainError("invalid_state", `Melhor Envio (${r.status}): ${o.message ?? o.error ?? "erro"}${det ? ` ${det}` : ""}`.slice(0, 400));
  }
  return j as T;
}

type MeUser = { firstname?: string; lastname?: string; email?: string; document?: string };
type MeCompany = { id: string | number; name?: string; document?: string | null };

async function accountInfo(token: string, fetcher: typeof fetch) {
  const u = await apiCall<MeUser>(token, "/api/v2/me", { method: "GET" }, fetcher);
  let companies: { id: string; name: string; document: string | null }[] = [];
  try {
    const cs = await apiCall<{ data?: MeCompany[] } | MeCompany[]>(token, "/api/v2/me/companies", { method: "GET" }, fetcher);
    const list = Array.isArray(cs) ? cs : cs?.data ?? [];
    companies = list.map((x) => ({ id: String(x.id), name: x.name ?? "Loja", document: x.document ?? null }));
  } catch { /* sem a permissão de lojas: segue sem a lista */ }
  return { name: [u.firstname, u.lastname].filter(Boolean).join(" ") || undefined, email: u.email, document: u.document, companies };
}

const expiry = (t: TokenResp) => (t.expires_in ? new Date(Date.now() + t.expires_in * 1000) : null);

/** Troca o ?code da volta do Melhor Envio pelos tokens e grava a conexão da empresa. */
export async function connectMelhorEnvio(actor: Actor, code: string, fetcher: typeof fetch = fetch) {
  if (!/^[\w.\-~]{10,4000}$/.test(code)) throw new DomainError("validation", "Código de autorização inválido.");
  const c = meConfig();
  const tok = await tokenCall({ grant_type: "authorization_code", redirect_uri: c.redirectUri, code }, fetcher);
  const account = await accountInfo(tok.access_token, fetcher);
  return runAs(actor, "integrations.manage", async (tx, ctx) => {
    const vals = { env: c.env, accessTokenEnc: seal(tok.access_token), refreshTokenEnc: tok.refresh_token ? seal(tok.refresh_token) : null,
      expiresAt: expiry(tok), account, connectedBy: ctx.userId, connectedAt: new Date(), updatedAt: new Date() };
    await tx.insert(integrations).values({ orgId: ctx.orgId, provider: "melhorenvio", ...vals })
      .onConflictDoUpdate({ target: [integrations.orgId, integrations.provider], set: vals });
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "integration.connected", entityType: "integration", entityId: "melhorenvio",
      data: { provider: "Melhor Envio", ambiente: c.env, conta: account.email ?? account.name ?? null, lojas: account.companies.map((x) => x.name) }, ip: actor.ip });
    return account;
  });
}

export async function disconnectMelhorEnvio(actor: Actor) {
  return runAs(actor, "integrations.manage", async (tx, ctx) => {
    const r = await tx.delete(integrations).where(eq(integrations.provider, "melhorenvio")).returning({ env: integrations.env });
    if (r.length) await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "integration.disconnected", entityType: "integration",
      entityId: "melhorenvio", data: { provider: "Melhor Envio" }, ip: actor.ip });
  });
}

/** Token válido da empresa (renova se faltar pouco). Dentro de uma transação já aberta. */
async function tokenTx(tx: Tx, ctx: Pick<TenantCtx, "orgId">, fetcher: typeof fetch): Promise<string> {
  const [row] = await tx.select().from(integrations).where(eq(integrations.provider, "melhorenvio")).for("update");
  if (!row) throw new DomainError("invalid_state", "Melhor Envio não conectado: vá em Configurações › Integrações e clique em Conectar.");
  if (row.env !== meConfig().env) throw new DomainError("invalid_state", `A conexão salva é do ambiente ${row.env}; o ERP está em ${meConfig().env}. Reconecte.`);
  const soon = row.expiresAt && row.expiresAt.getTime() - Date.now() < RENEW_BEFORE_MS;
  if (!soon) return open(row.accessTokenEnc);
  if (!row.refreshTokenEnc) throw new DomainError("invalid_state", "O acesso ao Melhor Envio venceu: clique em Reconectar.");
  const tok = await tokenCall({ grant_type: "refresh_token", refresh_token: open(row.refreshTokenEnc) }, fetcher);
  await tx.update(integrations).set({ accessTokenEnc: seal(tok.access_token), refreshTokenEnc: tok.refresh_token ? seal(tok.refresh_token) : row.refreshTokenEnc,
    expiresAt: expiry(tok), updatedAt: new Date() }).where(eq(integrations.provider, "melhorenvio"));
  void ctx;
  return tok.access_token;
}

/** Chamada autenticada à API do Melhor Envio em nome da empresa. */
export async function meFetch<T>(actor: Actor, perm: Parameters<typeof runAs>[1], path: string, init: RequestInit = { method: "GET" }, fetcher: typeof fetch = fetch) {
  const token = await runAs(actor, perm, (tx, ctx) => tokenTx(tx, ctx, fetcher));
  return apiCall<T>(token, path, init, fetcher);
}

/** Situação da conexão para a tela: conta, lojas e saldo da carteira (ao vivo; tolerante a falha). */
export async function melhorEnvioStatus(actor: Actor, fetcher: typeof fetch = fetch) {
  const c = meConfig();
  const row = await runAs(actor, "sales.read", async (tx) => (await tx.select({ env: integrations.env, account: integrations.account,
    connectedAt: integrations.connectedAt, expiresAt: integrations.expiresAt }).from(integrations).where(eq(integrations.provider, "melhorenvio")))[0] ?? null);
  let balance: number | null = null, problem: string | null = null;
  if (row) {
    try {
      const b = await meFetch<{ balance?: number | string }>(actor, "sales.read", "/api/v2/me/balance", { method: "GET" }, fetcher);
      balance = b?.balance !== undefined ? Number(b.balance) : null;
    } catch (e) { problem = e instanceof Error ? e.message : "Falha ao falar com o Melhor Envio."; }
  }
  return { configured: c.configured, env: c.env, redirectUri: c.redirectUri, connection: row, balance, problem };
}
