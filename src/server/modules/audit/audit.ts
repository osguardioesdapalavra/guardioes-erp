import { and, desc, eq, inArray, lt, sql } from "drizzle-orm";
import type { Tx } from "@/server/db/client";
import { auditLog } from "@/server/db/schema";

export type AuditEntry = {
  orgId: string | null;
  actorUserId: string | null;
  action: string;
  entityType?: string;
  entityId?: string;
  data?: Record<string, unknown>;
  ip?: string | null;
};

/** Grava na trilha (dentro da mesma transação da operação auditada). */
export async function audit(tx: Tx, e: AuditEntry) {
  await tx.insert(auditLog).values({
    orgId: e.orgId, actorUserId: e.actorUserId, action: e.action,
    entityType: e.entityType, entityId: e.entityId, data: e.data ?? {}, ip: e.ip ?? null,
  });
}

/** Lista a trilha da organização ativa (RLS garante o recorte), paginada por cursor. */
export async function listAudit(tx: Tx, opts: {
  before?: number; limit?: number; action?: string; actorUserId?: string; entityTypes?: string[]; entityId?: string;
  /** dias (AAAA-MM-DD) no fuso da empresa */ from?: string; to?: string; tz?: string;
} = {}) {
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
  const tz = opts.tz ?? "America/Sao_Paulo";
  const where = [];
  if (opts.before) where.push(lt(auditLog.id, opts.before));
  if (opts.action) where.push(eq(auditLog.action, opts.action));
  if (opts.actorUserId === "sistema") where.push(sql`${auditLog.actorUserId} is null`);
  else if (opts.actorUserId) where.push(eq(auditLog.actorUserId, opts.actorUserId));
  if (opts.entityTypes?.length) where.push(inArray(auditLog.entityType, opts.entityTypes));
  if (opts.entityId) where.push(eq(auditLog.entityId, opts.entityId));
  if (opts.from) where.push(sql`${auditLog.at} >= (${opts.from}::date)::timestamp at time zone ${tz}`);
  if (opts.to) where.push(sql`${auditLog.at} < (${opts.to}::date + 1)::timestamp at time zone ${tz}`);
  const rows = await tx.select().from(auditLog).where(where.length ? and(...where) : undefined)
    .orderBy(desc(auditLog.id)).limit(limit + 1);
  return { rows: rows.slice(0, limit), nextCursor: rows.length > limit ? rows[limit - 1].id : null };
}
