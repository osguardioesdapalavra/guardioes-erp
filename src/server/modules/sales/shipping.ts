/**
 * Expedição: a embalagem de envio é escolhida por PEDIDO, não por kit (regra do Daniel, 17/11).
 * Até N itens no pedido → envelope; acima → caixa. N, o envelope e a caixa são editáveis em Configurações › Expedição.
 * A embalagem entra na reserva da separação e baixa no envio, como qualquer item com estoque.
 */
import { and, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import type { Tx } from "@/server/db/client";
import { items, shippingSettings } from "@/server/db/schema";
import { DomainError } from "@/server/lib/errors";
import { audit } from "@/server/modules/audit/audit";
import { runAs, type Actor } from "@/server/modules/access/context";
import { parseOrThrow } from "@/server/modules/identity/identity";

export type ShippingSettings = { envelopeItemId: string | null; boxItemId: string | null; envelopeMaxItems: number };

export async function shippingTx(tx: Tx, orgId: string): Promise<ShippingSettings> {
  const [s] = await tx.select().from(shippingSettings).where(eq(shippingSettings.orgId, orgId));
  return s ? { envelopeItemId: s.envelopeItemId, boxItemId: s.boxItemId, envelopeMaxItems: s.envelopeMaxItems }
    : { envelopeItemId: null, boxItemId: null, envelopeMaxItems: 6 };
}

/** Qual embalagem vai no pedido, dado o que ele leva (já aberto em itens de estoque). null = nada configurado. */
export function choosePackaging(s: ShippingSettings, needs: { itemId: string; qty: string }[]): string | null {
  const own = new Set([s.envelopeItemId, s.boxItemId].filter(Boolean));
  const count = needs.filter((n) => !own.has(n.itemId)).reduce((a, n) => a + Math.ceil(Number(n.qty)), 0);
  if (!count) return null;
  if (count <= s.envelopeMaxItems) return s.envelopeItemId ?? s.boxItemId;
  return s.boxItemId ?? s.envelopeItemId;
}

const optId = z.union([z.literal(""), z.uuid()]).optional().transform((v) => v || null);
export const shippingSchema = z.object({
  envelopeItemId: optId,
  boxItemId: optId,
  envelopeMaxItems: z.coerce.number().int("Número inteiro.").min(1, "Pelo menos 1 item.").max(1000, "Até 1000."),
});

export async function getShipping(actor: Actor) {
  return runAs(actor, "sales.read", async (tx, ctx) => {
    const s = await shippingTx(tx, ctx.orgId);
    const options = await tx.select({ id: items.id, sku: items.sku, name: items.name, costRef: items.costRef, avgCost: items.avgCost })
      .from(items).where(and(eq(items.stockTracked, true), isNull(items.archivedAt), inArray(items.kind, ["embalagem", "componente"])))
      .orderBy(items.sku);
    return { settings: s, options };
  });
}

export async function saveShipping(actor: Actor, input: z.input<typeof shippingSchema>) {
  const d = parseOrThrow(shippingSchema, input);
  return runAs(actor, "shipping.manage", async (tx, ctx) => {
    const ids = [d.envelopeItemId, d.boxItemId].filter((x): x is string => !!x);
    if (ids.length) {
      const found = await tx.select({ id: items.id, tracked: items.stockTracked }).from(items).where(inArray(items.id, ids));
      if (found.length !== new Set(ids).size || found.some((f) => !f.tracked)) {
        throw new DomainError("validation", "Escolha itens do catálogo que tenham estoque.");
      }
    }
    const values = { envelopeItemId: d.envelopeItemId, boxItemId: d.boxItemId, envelopeMaxItems: d.envelopeMaxItems };
    const [s] = await tx.insert(shippingSettings).values({ orgId: ctx.orgId, ...values })
      .onConflictDoUpdate({ target: shippingSettings.orgId, set: { ...values, updatedAt: new Date() } }).returning();
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "shipping.settings", entityType: "shipping_settings", entityId: ctx.orgId,
      data: values, ip: actor.ip });
    return s;
  });
}

