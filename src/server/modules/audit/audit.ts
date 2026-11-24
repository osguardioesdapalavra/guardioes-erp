import { and, desc, eq, lt } from "drizzle-orm";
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
export async function listAudit(tx: Tx, opts: { before?: number; limit?: number; action?: string } = {}) {
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
  const where = [];
  if (opts.before) where.push(lt(auditLog.id, opts.before));
  if (opts.action) where.push(eq(auditLog.action, opts.action));
  const rows = await tx.select().from(auditLog).where(where.length ? and(...where) : undefined)
    .orderBy(desc(auditLog.id)).limit(limit + 1);
  return { rows: rows.slice(0, limit), nextCursor: rows.length > limit ? rows[limit - 1].id : null };
}

