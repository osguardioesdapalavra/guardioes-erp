/**
 * API do Portal do Lojista. O site chama /lojista/api/* e o Netlify repassa para cá (mesmo domínio para o navegador),
 * então o cookie da sessão fica no domínio do site, só no caminho /lojista.
 *
 *   GET  info                  tipos de negócio e contato (público)
 *   GET  cnpj/:cnpj            consulta pública do CNPJ (BrasilAPI)
 *   POST cadastro              pré-cadastro do lojista
 *   POST entrar | sair | esqueci | senha
 *   GET  eu | catalogo | pedidos | pedidos/:id      (com sessão)
 *   POST pedidos                                     (com sessão)
 */
import { isDomainError, DomainError } from "@/server/lib/errors";
import {
  cnpjLookup, orgBySlug, PORTAL_COOKIE, portalCatalog, portalCreateOrder, portalForgot, portalLogin, portalLogout, portalMe, portalOrder, portalOrders,
  portalOriginAllowed, portalSetPassword, publicInfo, registrationStatus, resolvePortalSession, submitApplication,
} from "@/server/modules/portal/portal";

type Ctx = { params: Promise<{ org: string; path: string[] }> };

function out(body: unknown, status = 200, extra: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...extra } });
}

function fail(e: unknown) {
  if (isDomainError(e)) return out({ error: { code: e.code, message: e.message, fields: e.fields } }, e.status);
  console.error("[portal] erro inesperado", e);
  return out({ error: { code: "internal", message: "Algo deu errado do nosso lado. Tente de novo em instantes." } }, 500);
}

function meta(req: Request) {
  const h = req.headers;
  // via proxy do site, o primeiro endereço de x-forwarded-for é o do lojista
  const ip = h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-nf-client-connection-ip") || h.get("x-real-ip") || null;
  return { ip: ip && /^[0-9a-fA-F:.]+$/.test(ip) ? ip : null, userAgent: h.get("user-agent") };
}

function readCookie(req: Request) {
  const raw = req.headers.get("cookie") ?? "";
  for (const part of raw.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === PORTAL_COOKIE) return decodeURIComponent(v.join("="));
  }
  return undefined;
}

function cookie(value: string, maxAge: number) {
  const path = process.env.PORTAL_COOKIE_PATH ?? "/lojista";
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${PORTAL_COOKIE}=${value}; Path=${path}; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure}`;
}

async function body(req: Request): Promise<Record<string, unknown>> {
  if (!req.headers.get("content-type")?.includes("application/json")) throw new DomainError("validation", "Envie os dados como JSON.");
  const t = await req.text();
  if (t.length > 50_000) throw new DomainError("validation", "Dados grandes demais.");
  try { const v = JSON.parse(t); if (v && typeof v === "object" && !Array.isArray(v)) return v; } catch { /* abaixo */ }
  throw new DomainError("validation", "Dados inválidos.");
}

async function setup(req: Request, ctx: Ctx) {
  const { org, path } = await ctx.params;
  const orgId = await orgBySlug(org);
  if (!orgId) throw new DomainError("not_found", "Portal não encontrado.");
  return { orgId, path: path.join("/") };
}

async function session(req: Request, orgId: string) {
  const s = await resolvePortalSession(orgId, readCookie(req));
  if (!s) throw new DomainError("unauthenticated", "Sua sessão terminou. Entre de novo.");
  return s;
}

export async function GET(req: Request, ctx: Ctx) {
  try {
    const { orgId, path } = await setup(req, ctx);
    if (path === "info") return out({ data: await publicInfo(orgId) });
    const cnpj = /^cnpj\/(\d{14})$/.exec(path);
    if (cnpj) return out({ data: await cnpjLookup(cnpj[1]) });
    const reg = /^cadastro\/(\d{14})$/.exec(path);
    if (reg) return out({ data: await registrationStatus(orgId, reg[1]) });
    const s = await session(req, orgId);
    if (path === "eu") return out({ data: await portalMe(s) });
    if (path === "catalogo") return out({ data: await portalCatalog(s) });
    if (path === "pedidos") return out({ data: await portalOrders(s) });
    const one = /^pedidos\/([0-9a-f-]{36})$/i.exec(path);
    if (one) return out({ data: await portalOrder(s, one[1]) });
    throw new DomainError("not_found", "Endereço não encontrado.");
  } catch (e) { return fail(e); }
}

export async function POST(req: Request, ctx: Ctx) {
  try {
    // CSRF: só o próprio site pode mandar dados
    if (!portalOriginAllowed(req.headers.get("origin"))) throw new DomainError("forbidden", "Origem não permitida.");
    const { orgId, path } = await setup(req, ctx);
    const m = meta(req);
    if (path === "cadastro") return out({ data: await submitApplication(orgId, await body(req), m) }, 201);
    if (path === "entrar") {
      const s = await portalLogin(orgId, await body(req), m);
      return out({ data: { ok: true } }, 200, { "set-cookie": cookie(s.token, s.maxAge) });
    }
    if (path === "sair") {
      await portalLogout(orgId, readCookie(req));
      return out({ data: { ok: true } }, 200, { "set-cookie": cookie("", 0) });
    }
    if (path === "esqueci") return out({ data: await portalForgot(orgId, await body(req), m) });
    if (path === "senha") {
      const s = await portalSetPassword(orgId, await body(req), m);
      return out({ data: { ok: true } }, 200, { "set-cookie": cookie(s.token, s.maxAge) });
    }
    if (path === "pedidos") {
      const s = await session(req, orgId);
      return out({ data: await portalCreateOrder(s, await body(req)) }, 201);
    }
    throw new DomainError("not_found", "Endereço não encontrado.");
  } catch (e) { return fail(e); }
}
