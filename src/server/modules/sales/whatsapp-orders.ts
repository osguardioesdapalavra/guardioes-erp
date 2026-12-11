/** WhatsApp no pedido: monta a mensagem da situação, grava no histórico ("WhatsApp: {modelo}") e devolve o link do WhatsApp. */
import { and, desc, eq, inArray, like, sql } from "drizzle-orm";
import { customers, orderEvents, orderItems, orders, shipments } from "@/server/db/schema";
import { DomainError } from "@/server/lib/errors";
import { audit } from "@/server/modules/audit/audit";
import { runAs, type Actor } from "@/server/modules/access/context";
import { formatOrderNumber } from "./format";
import { logEvent } from "./orders";
import { templateBody } from "./recovery";
import { renderMessage, TEMPLATES, waLink, whatsPlan, type TemplateKey } from "./whatsapp";

export async function orderWhatsappSend(actor: Actor, orderId: string, keyIn?: string | null) {
  return runAs(actor, "sales.read", async (tx, ctx) => {
    const [row] = await tx.select({ o: orders, reseller: customers.reseller, cWhats: customers.whatsapp, cPhone: customers.phone })
      .from(orders).leftJoin(customers, eq(customers.id, orders.customerId)).where(eq(orders.id, orderId));
    if (!row) throw new DomainError("not_found", "Pedido não encontrado.");
    const o = row.o;
    const plan = whatsPlan({ status: o.status, channel: o.channel, modality: o.modality, refundedAt: o.refundedAt, customerName: o.customerName,
      phone: o.customerPhone || row.cWhats || row.cPhone, reseller: row.reseller });
    if (!plan.show) throw new DomainError("validation", "Este pedido não tem mensagem de WhatsApp (marketplace, cancelado ou estornado).");
    if (!plan.phone) throw new DomainError("validation", "Sem WhatsApp válido neste pedido nem no cadastro do cliente.");
    const key = (keyIn && plan.options.includes(keyIn as TemplateKey) ? keyIn : plan.options[0]) as TemplateKey;
    const lines = await tx.select({ d: orderItems.description, q: orderItems.qty }).from(orderItems).where(eq(orderItems.orderId, o.id)).orderBy(orderItems.id);
    const kit = lines.map((l) => (Number(l.q) > 1 ? `${Number(l.q)} × ${l.d}` : l.d)).join(", ");
    // transportadora da etiqueta mais recente (link de rastreio certo: Correios ou Melhor Rastreio para Jadlog e outras)
    const [ship] = await tx.select({ carrier: shipments.carrier }).from(shipments).where(eq(shipments.orderId, o.id)).orderBy(desc(shipments.createdAt)).limit(1);
    const text = renderMessage(await templateBody(tx, key), { customerName: o.customerName, pedido: o.externalRef ?? formatOrderNumber(o.number), kit,
      rastreio: o.trackingCode, carrier: ship?.carrier ?? null });
    const label = TEMPLATES[key].label;
    await logEvent(tx, ctx, o.id, o.status, o.status, `WhatsApp: ${label}`);
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "order.whatsapp", entityType: "order", entityId: o.id, data: { key }, ip: actor.ip });
    return { url: waLink(plan.phone, text), text, label, at: new Date().toISOString() };
  });
}

/** Último WhatsApp de cada pedido (para o ✓ "enviado hoje 14:32"). */
export async function lastWhatsapp(actor: Actor, orderIds: string[]) {
  if (!orderIds.length) return new Map<string, { at: Date; note: string }>();
  return runAs(actor, "sales.read", async (tx) => {
    const rows = await tx.selectDistinctOn([orderEvents.orderId], { id: orderEvents.orderId, at: orderEvents.at, note: orderEvents.note })
      .from(orderEvents).where(and(inArray(orderEvents.orderId, orderIds), like(orderEvents.note, "WhatsApp:%")))
      .orderBy(orderEvents.orderId, desc(orderEvents.at));
    return new Map(rows.map((r) => [r.id, { at: r.at, note: r.note ?? "" }]));
  });
}

/** O que o botão precisa saber de cada pedido da lista (telefone do pedido ou do cadastro, se é lojista). */
export async function whatsContext(actor: Actor, orderIds: string[]) {
  if (!orderIds.length) return new Map<string, { reseller: boolean; phone: string | null }>();
  return runAs(actor, "sales.read", async (tx) => {
    const rows = await tx.select({ id: orders.id, reseller: customers.reseller, phone: sql<string | null>`coalesce(nullif(${orders.customerPhone}, ''), ${customers.whatsapp}, ${customers.phone})` })
      .from(orders).leftJoin(customers, eq(customers.id, orders.customerId)).where(inArray(orders.id, orderIds));
    return new Map(rows.map((r) => [r.id, { reseller: !!r.reseller, phone: r.phone }]));
  });
}
