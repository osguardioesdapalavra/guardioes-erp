/**
 * Montar caixas de 15 (Regra da caixa de 15, 07/12/2026). A contagem das caixas é global e contínua:
 * cada montagem pega as próximas caixas (nº 14, 15…) e guarda o que vai em cada uma, para imprimir e conferir.
 * Os pacotes já estão no estoque (PACOTE-ORIGEM); aqui é a lista de quais personagens vão em cada caixa.
 */
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { boxAssemblies, orders } from "@/server/db/schema";
import { audit } from "@/server/modules/audit/audit";
import { runAs, type Actor } from "@/server/modules/access/context";
import { DomainError } from "@/server/lib/errors";
import { parseOrThrow } from "@/server/modules/identity/identity";
import type { Tx } from "@/server/db/client";
import { planBoxes } from "./box-rule";

async function nextNo(tx: Tx) {
  const [r] = await tx.execute(sql`select coalesce(max(first_no + box_count), 1)::int as n from erp.box_assemblies where canceled_at is null`) as unknown as [{ n: number }];
  return r.n;
}

export const boxesSchema = z.object({
  count: z.coerce.number({ error: "Quantas caixas." }).int("Número inteiro.").min(1, "Pelo menos 1 caixa.").max(500, "No máximo 500 caixas de uma vez."),
  orderId: z.union([z.uuid(), z.literal("")]).optional().transform((v) => v || null),
  notes: z.string().trim().max(500).optional().transform((v) => v || null),
});

/** Próximo número de caixa e as últimas montagens. */
export async function boxOverview(actor: Actor) {
  return runAs(actor, "production.read", async (tx) => {
    const next = await nextNo(tx);
    const recent = await tx.select().from(boxAssemblies).where(isNull(boxAssemblies.canceledAt)).orderBy(desc(boxAssemblies.firstNo)).limit(10);
    const openOrders = await tx.execute(sql`
      select o.id, o.number, coalesce(c.trade_name, c.name, o.customer_name) as name,
             coalesce((select sum(oi.qty * coalesce((select sum(cc.qty) from erp.item_components cc where cc.parent_id = oi.item_id), 1)) from erp.order_items oi where oi.order_id = o.id), 0)::int as packs
        from erp.orders o left join erp.customers c on c.id = o.customer_id
       where o.status not in ('cancelado') and o.modality in ('faturada', 'consignacao', 'venda') and coalesce(c.reseller, false)
         and o.created_at > now() - interval '60 days'
       order by o.created_at desc limit 40`) as unknown as { id: string; number: number; name: string; packs: number }[];
    return { next, recent, openOrders: [...openOrders] };
  });
}

/** Monta as próximas `count` caixas (opcionalmente para um pedido). */
export async function assembleBoxes(actor: Actor, input: z.input<typeof boxesSchema>) {
  const d = parseOrThrow(boxesSchema, input);
  return runAs(actor, "production.execute", async (tx, ctx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('box_assemblies:' || ${ctx.orgId}))`);   // dois ao mesmo tempo não pegam o mesmo número
    let customerName: string | null = null;
    if (d.orderId) {
      const [o] = await tx.select({ id: orders.id, name: orders.customerName }).from(orders).where(eq(orders.id, d.orderId));
      if (!o) throw new DomainError("not_found", "Pedido não encontrado.");
      customerName = o.name;
    }
    const first = await nextNo(tx);
    const plan = planBoxes(first, d.count);
    const [row] = await tx.insert(boxAssemblies).values({ orgId: ctx.orgId, firstNo: first, boxCount: d.count, orderId: d.orderId, customerName,
      plan: { boxes: plan.boxes, totals: plan.totals, packs: plan.packs, kinds: plan.kinds }, notes: d.notes, createdBy: ctx.userId }).returning();
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "boxes.assembled", entityType: "box_assembly", entityId: row.id,
      data: { first, last: plan.last, kinds: plan.kinds, packs: plan.packs, orderId: d.orderId }, ip: actor.ip });
    return { ...row, last: plan.last };
  });
}

export async function getBoxAssembly(actor: Actor, id: string) {
  return runAs(actor, "production.read", async (tx) => {
    const [row] = await tx.select().from(boxAssemblies).where(eq(boxAssemblies.id, id));
    if (!row) throw new DomainError("not_found", "Montagem não encontrada.");
    const [o] = row.orderId ? await tx.select({ number: orders.number }).from(orders).where(eq(orders.id, row.orderId)) : [];
    const isLast = (await nextNo(tx)) === row.firstNo + row.boxCount && !row.canceledAt;
    return { ...row, orderNumber: o?.number ?? null, isLast, plan: row.plan as ReturnType<typeof planBoxes> };
  });
}

/** Desfaz a última montagem (só a última, para a contagem continuar sem buraco). */
export async function undoBoxAssembly(actor: Actor, id: string) {
  return runAs(actor, "production.execute", async (tx, ctx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('box_assemblies:' || ${ctx.orgId}))`);
    const [row] = await tx.select().from(boxAssemblies).where(and(eq(boxAssemblies.id, id), isNull(boxAssemblies.canceledAt))).for("update");
    if (!row) throw new DomainError("not_found", "Montagem não encontrada.");
    if ((await nextNo(tx)) !== row.firstNo + row.boxCount) throw new DomainError("invalid_state", "Só dá para desfazer a última montagem.");
    await tx.update(boxAssemblies).set({ canceledAt: new Date() }).where(eq(boxAssemblies.id, row.id));
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "boxes.undone", entityType: "box_assembly", entityId: row.id,
      data: { first: row.firstNo, count: row.boxCount }, ip: actor.ip });
    return row;
  });
}
