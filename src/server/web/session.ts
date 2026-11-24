import "server-only";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { and, asc, eq, sql } from "drizzle-orm";
import { getDb } from "@/server/db/client";
import { memberships, organizations, roles } from "@/server/db/schema";
import { markVerified, type TenantCtx } from "@/server/modules/access/context";
import { isPermission } from "@/server/modules/access/permissions";
import { resolveSession, resolveSessionTx, type RequestMeta, type SessionInfo } from "@/server/modules/identity/identity";

export const SESSION_COOKIE = "erp_sessao";

export async function requestMeta(): Promise<RequestMeta> {
  const h = await headers();
  const fwd = h.get("x-forwarded-for")?.split(",")[0]?.trim();
  const ip = fwd || h.get("x-real-ip") || null;
  return { ip: ip && /^[0-9a-fA-F:.]+$/.test(ip) ? ip : null, userAgent: h.get("user-agent") };
}

export async function setSessionCookie(token: string, expiresAt: Date) {
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", expires: expiresAt,
  });
}

export async function clearSessionCookie() {
  (await cookies()).delete(SESSION_COOKIE);
}

/** Sessão da requisição atual (memorizada por requisição). */
export const getSession = cache(async (): Promise<SessionInfo | null> => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  return resolveSession(token);
});

export async function requireSession(): Promise<SessionInfo> {
  const s = await getSession();
  if (!s) redirect("/entrar");
  return s;
}

export type Tenant = TenantCtx & { session: SessionInfo; orgs: { id: string; name: string; roleName: string }[] };

/**
 * Usuário logado COM organização ativa e vínculo válido; senão redireciona.
 * Sessão, vínculo, permissões e lista de organizações saem de UMA transação (o banco fica em
 * outra região: cada ida conta). O contexto volta marcado como conferido, e as leituras da
 * página que recebem esse objeto não refazem a checagem do vínculo.
 */
export const requireTenant = cache(async (): Promise<Tenant> => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const meta = await requestMeta();
  const r = await getDb().transaction(async (tx) => {
    const session = await resolveSessionTx(tx, token);   // sessões não têm RLS: não precisa de contexto
    if (!session) return { to: "/entrar" as const };
    if (!session.activeOrgId) return { to: "/app/organizacoes" as const };
    await tx.execute(sql`select set_config('app.user_id', ${session.userId}, true), set_config('app.org_id', ${session.activeOrgId}, true)`);
    // vínculo + permissões + lista de organizações numa consulta só
    const rows = await tx.select({ orgId: organizations.id, orgName: organizations.name, tz: organizations.timezone,
      archived: organizations.archivedAt, status: memberships.status, key: roles.key, roleName: roles.name, perms: roles.permissions })
      .from(memberships).innerJoin(organizations, eq(organizations.id, memberships.orgId))
      .innerJoin(roles, and(eq(roles.id, memberships.roleId), eq(roles.orgId, memberships.orgId)))
      .where(eq(memberships.userId, session.userId)).orderBy(asc(organizations.name));
    const m = rows.find((x) => x.orgId === session.activeOrgId);
    if (!m || m.status !== "active" || m.archived) return { to: "/app/organizacoes" as const };
    const ctx: TenantCtx = { userId: session.userId, orgId: session.activeOrgId, ip: meta.ip, roleKey: m.key, roleName: m.roleName,
      permissions: new Set(m.perms.filter(isPermission)), timezone: m.tz };
    const orgs = rows.filter((x) => x.status === "active" && !x.archived).map((x) => ({ id: x.orgId, name: x.orgName, roleName: x.roleName }));
    return { tenant: { ...ctx, session, orgs } };
  });
  if (r.to || !r.tenant) redirect(r.to ?? "/entrar");
  return markVerified(r.tenant);
});

