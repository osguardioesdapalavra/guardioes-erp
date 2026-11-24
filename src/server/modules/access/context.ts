/**
 * Execução autorizada dentro de uma organização.
 * runAs() abre a transação com o contexto do tenant, confere o vínculo ativo
 * e as permissões do papel NA MESMA transação (sem janela entre checar e agir)
 * e só então executa a operação.
 */
import { and, eq } from "drizzle-orm";
import { inScope, type Tx } from "@/server/db/client";
import { memberships, organizations, roles } from "@/server/db/schema";
import { DomainError } from "@/server/lib/errors";
import { isPermission, type Permission } from "./permissions";

export type Actor = { userId: string; orgId: string; ip?: string | null };
export type TenantCtx = Actor & { roleKey: string; roleName: string; permissions: Set<Permission>; timezone: string };

export async function loadTenant(tx: Tx, actor: Actor): Promise<TenantCtx | null> {
  const [m] = await tx.select({ status: memberships.status, key: roles.key, name: roles.name, perms: roles.permissions,
    tz: organizations.timezone, archived: organizations.archivedAt })
    .from(memberships).innerJoin(roles, and(eq(roles.id, memberships.roleId), eq(roles.orgId, memberships.orgId)))
    .innerJoin(organizations, eq(organizations.id, memberships.orgId))
    .where(and(eq(memberships.orgId, actor.orgId), eq(memberships.userId, actor.userId))).limit(1);
  if (!m || m.status !== "active" || m.archived) return null;
  return { ...actor, roleKey: m.key, roleName: m.name, permissions: new Set(m.perms.filter(isPermission)), timezone: m.tz };
}

/**
 * Contextos já conferidos nesta requisição (ver requireTenant). Um WeakSet não pode ser forjado:
 * só o objeto criado pelo servidor está aqui, nunca algo montado a partir de dados do usuário.
 * runAs pula a releitura do vínculo para eles (a permissão continua sendo checada).
 */
const verified = new WeakSet<object>();
export function markVerified<T extends TenantCtx>(ctx: T): T { verified.add(ctx); return ctx; }

export function can(ctx: TenantCtx, p: Permission) { return ctx.permissions.has(p); }

export function assertCan(ctx: TenantCtx, p: Permission) {
  if (!ctx.permissions.has(p)) throw new DomainError("forbidden", "Seu papel não permite esta ação.");
}

export async function runAs<T>(actor: Actor, need: Permission | null, fn: (tx: Tx, ctx: TenantCtx) => Promise<T>): Promise<T> {
  return inScope({ userId: actor.userId, orgId: actor.orgId }, async (tx) => {
    const ctx = verified.has(actor) ? (actor as TenantCtx) : await loadTenant(tx, actor);
    if (!ctx) throw new DomainError("forbidden", "Você não tem acesso a esta organização.");
    if (need) assertCan(ctx, need);
    return fn(tx, ctx);
  });
}

