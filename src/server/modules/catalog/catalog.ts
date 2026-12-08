/**
 * Catálogo: itens (produtos, kits, matérias-primas, embalagens, componentes)
 * e a composição de kits/pacotes.
 * Regras:
 * - SKU único por organização, em maiúsculas.
 * - Kit não tem estoque próprio: o estoque é dos componentes.
 * - Composição sem ciclos (um kit não pode conter a si mesmo, nem indiretamente).
 * - Nada é apagado: item fora de uso é arquivado.
 */
import { and, asc, eq, ilike, inArray, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import type { Tx } from "@/server/db/client";
import { itemComponents, items, stockBalances, stockMovements, units } from "@/server/db/schema";
import { DomainError, fromPg } from "@/server/lib/errors";
import { parseQty } from "@/server/lib/qty";
import { audit } from "@/server/modules/audit/audit";
import { runAs, type Actor } from "@/server/modules/access/context";
import { parseOrThrow } from "@/server/modules/identity/identity";

export const KINDS = ["produto", "kit", "materia_prima", "embalagem", "componente"] as const;
export const UNITS = ["un", "g", "kg", "m", "ml"] as const;
export type ItemKind = (typeof KINDS)[number];

const optText = (max: number) => z.string().trim().max(max).nullish().transform((v) => (v ? v : null));
const money = (scale: 2 | 4) => z.union([z.string(), z.number()]).nullish().transform((v, ctx) => {
  if (v === null || v === undefined || String(v).trim() === "") return null;
  let s = String(v).trim().replace(/^R\$\s*/, "");
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
  const re = scale === 2 ? /^\d{1,12}(\.\d{1,2})?$/ : /^\d{1,10}(\.\d{1,4})?$/;
  if (!re.test(s)) { ctx.addIssue({ code: "custom", message: `Valor inválido (até ${scale} casas).` }); return z.NEVER; }
  return s;
});

export const itemSchema = z.object({
  sku: z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9._-]{0,39}$/, "SKU: letras, números, ponto, hífen ou _ (até 40)."),
  name: z.string().trim().min(2, "Dê um nome ao item.").max(160),
  description: optText(2000),
  kind: z.enum(KINDS),
  unit: z.enum(UNITS).default("un"),
  category: optText(80),
  brand: optText(80),
  attributes: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])).default({}),
  sellable: z.boolean().default(false),
  price: money(2),
  costRef: money(4),
  minStock: z.union([z.string(), z.number()]).nullish().transform((v) =>
    v === null || v === undefined || String(v).trim() === "" ? null : parseQty(v, { field: "minStock", allowZero: true })),
  ncm: z.string().trim().nullish().transform((v) => (v ? v.replace(/\D/g, "") || null : null))
    .refine((v) => v === null || /^\d{8}$/.test(v), "NCM tem 8 dígitos (confirme com o contador)."),
  gtin: z.string().trim().nullish().transform((v) => (v ? v : null))
    .refine((v) => v === null || /^\d{8,14}$/.test(v), "Código de barras inválido."),
  // Portal do Lojista (0041). Opcionais: quem não manda (importações, testes) não mexe no que está salvo.
  portalVisible: z.boolean().optional(),
  portalBlurb: z.string().max(300, "Texto do portal: até 300 caracteres.").optional().transform((v) => (v === undefined ? undefined : v.trim() || null)),
  suggestedRetail: z.string().optional().transform((v, c) => {
    if (v === undefined) return undefined;
    if (!v.trim()) return null;
    const n = Number(v.trim().replace(/\./g, "").replace(",", "."));
    if (!Number.isFinite(n) || n < 0) { c.addIssue({ code: "custom", message: "Preço sugerido inválido." }); return z.NEVER; }
    return n.toFixed(2);
  }),
});
export type ItemInput = z.input<typeof itemSchema>;

function normalize(data: z.output<typeof itemSchema>) {
  return { ...data, stockTracked: data.kind !== "kit" };
}

export async function listItems(actor: Actor, opts: { kind?: ItemKind; q?: string; includeArchived?: boolean } = {}) {
  return runAs(actor, "catalog.read", async (tx) => {
    const where = [];
    if (!opts.includeArchived) where.push(isNull(items.archivedAt));
    if (opts.kind) where.push(eq(items.kind, opts.kind));
    if (opts.q?.trim()) where.push(or(ilike(items.name, `%${opts.q.trim()}%`), ilike(items.sku, `%${opts.q.trim()}%`)));
    return tx.select({
      item: items,
      onHand: sql<string>`coalesce((select sum(b.on_hand) from erp.stock_balances b where b.item_id = items.id), 0)::text`,
      reserved: sql<string>`coalesce((select sum(b.reserved) from erp.stock_balances b where b.item_id = items.id), 0)::text`,
    }).from(items).where(where.length ? and(...where) : undefined).orderBy(asc(items.kind), asc(items.sku));
  });
}

export async function getItem(actor: Actor, itemId: string) {
  return runAs(actor, "catalog.read", async (tx) => {
    const [item] = await tx.select().from(items).where(eq(items.id, itemId)).limit(1);
    if (!item) throw new DomainError("not_found", "Item não encontrado.");
    const components = await tx.select({ id: items.id, sku: items.sku, name: items.name, unit: items.unit, qty: itemComponents.qty })
      .from(itemComponents).innerJoin(items, eq(items.id, itemComponents.componentId))
      .where(eq(itemComponents.parentId, itemId)).orderBy(asc(items.sku));
    const usedIn = await tx.select({ id: items.id, sku: items.sku, name: items.name, qty: itemComponents.qty })
      .from(itemComponents).innerJoin(items, eq(items.id, itemComponents.parentId))
      .where(eq(itemComponents.componentId, itemId)).orderBy(asc(items.sku));
    const balances = await tx.select({ unitId: units.id, unitName: units.name, onHand: stockBalances.onHand, reserved: stockBalances.reserved })
      .from(stockBalances).innerJoin(units, eq(units.id, stockBalances.unitId))
      .where(eq(stockBalances.itemId, itemId)).orderBy(asc(units.name));
    const movements = await tx.select({ m: stockMovements, unitName: units.name }).from(stockMovements)
      .innerJoin(units, eq(units.id, stockMovements.unitId))
      .where(eq(stockMovements.itemId, itemId)).orderBy(sql`${stockMovements.id} desc`).limit(50);
    return { item, components, usedIn, balances, movements };
  });
}

export async function createItem(actor: Actor, input: ItemInput) {
  const data = normalize(parseOrThrow(itemSchema, input));
  return runAs(actor, "catalog.manage", async (tx) => {
    try {
      const [it] = await tx.insert(items).values({ orgId: actor.orgId, ...data }).returning();
      await audit(tx, { orgId: actor.orgId, actorUserId: actor.userId, action: "item.created", entityType: "item",
        entityId: it.id, ip: actor.ip, data: { sku: it.sku, name: it.name, kind: it.kind } });
      return it;
    } catch (e) { fromPg(e, `Já existe um item com o SKU ${data.sku}.`); }
  });
}

export async function updateItem(actor: Actor, itemId: string, input: ItemInput) {
  const data = normalize(parseOrThrow(itemSchema, input));
  return runAs(actor, "catalog.manage", async (tx) => {
    const [before] = await tx.select().from(items).where(eq(items.id, itemId)).for("update");
    if (!before) throw new DomainError("not_found", "Item não encontrado.");
    if (before.kind !== data.kind) {
      const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(stockMovements).where(eq(stockMovements.itemId, itemId));
      if (n > 0) throw new DomainError("invalid_state", "O tipo não pode mudar depois que o item teve movimentação de estoque.");
    }
    if (before.unit !== data.unit) {
      const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(stockMovements).where(eq(stockMovements.itemId, itemId));
      if (n > 0) throw new DomainError("invalid_state", "A unidade não pode mudar depois que o item teve movimentação (os saldos ficariam errados).");
    }
    try {
      await tx.update(items).set(data).where(eq(items.id, itemId));
    } catch (e) { fromPg(e, `Já existe um item com o SKU ${data.sku}.`); }
    const changed = Object.fromEntries(Object.entries(data).filter(([k, v]) =>
      JSON.stringify((before as Record<string, unknown>)[k]) !== JSON.stringify(v)).map(([k, v]) =>
      [k, { de: (before as Record<string, unknown>)[k], para: v }]));
    await audit(tx, { orgId: actor.orgId, actorUserId: actor.userId, action: "item.updated", entityType: "item",
      entityId: itemId, ip: actor.ip, data: changed });
  });
}

export async function setItemArchived(actor: Actor, itemId: string, archived: boolean) {
  return runAs(actor, "catalog.manage", async (tx) => {
    if (archived) {
      const [{ total }] = await tx.select({ total: sql<string>`coalesce(sum(on_hand),0)::text` })
        .from(stockBalances).where(eq(stockBalances.itemId, itemId));
      if (Number(total) !== 0) throw new DomainError("invalid_state", "Zere o estoque do item antes de arquivá-lo.");
    }
    const r = await tx.update(items).set({ archivedAt: archived ? new Date() : null }).where(eq(items.id, itemId)).returning({ id: items.id });
    if (!r.length) throw new DomainError("not_found", "Item não encontrado.");
    await audit(tx, { orgId: actor.orgId, actorUserId: actor.userId, action: archived ? "item.archived" : "item.restored",
      entityType: "item", entityId: itemId, ip: actor.ip });
  });
}

/** Substitui toda a composição do item (kit ou pacote). */
export async function setComponents(actor: Actor, parentId: string, list: { componentId: string; qty: string | number }[]) {
  const rows = list.map((c, i) => ({ componentId: c.componentId, qty: parseQty(c.qty, { field: `components.${i}.qty` }) }));
  if (new Set(rows.map((r) => r.componentId)).size !== rows.length) {
    throw new DomainError("validation", "Cada componente aparece uma vez só; some as quantidades.");
  }
  return runAs(actor, "catalog.manage", async (tx) => {
    const [parent] = await tx.select().from(items).where(eq(items.id, parentId)).for("update");
    if (!parent) throw new DomainError("not_found", "Item não encontrado.");
    if (rows.some((r) => r.componentId === parentId)) throw new DomainError("invalid_state", "Um item não pode conter a si mesmo.");
    if (rows.length) {
      const found = await tx.select({ id: items.id }).from(items).where(inArray(items.id, rows.map((r) => r.componentId)));
      if (found.length !== rows.length) throw new DomainError("not_found", "Algum componente não existe nesta organização.");
      // ciclo: algum componente já contém (direta ou indiretamente) o item pai?
      const [{ cycle }] = await tx.execute(sql`
        with recursive desc_ as (
          select unnest(${`{${rows.map((r) => r.componentId).join(",")}}`}::uuid[]) as id
          union select ic.component_id from erp.item_components ic join desc_ d on ic.parent_id = d.id)
        select exists(select 1 from desc_ where id = ${parentId}) as cycle`) as unknown as [{ cycle: boolean }];
      if (cycle) throw new DomainError("invalid_state", "Essa composição criaria um ciclo (um item dentro dele mesmo).");
    }
    await tx.delete(itemComponents).where(eq(itemComponents.parentId, parentId));
    if (rows.length) await tx.insert(itemComponents).values(rows.map((r) => ({ orgId: actor.orgId, parentId, ...r })));
    await audit(tx, { orgId: actor.orgId, actorUserId: actor.userId, action: "item.components_set", entityType: "item",
      entityId: parentId, ip: actor.ip, data: { componentes: rows } });
  });
}

/** Para seletores: itens ativos de um ou mais tipos. */
export async function itemOptions(tx: Tx, kinds?: ItemKind[]) {
  return tx.select({ id: items.id, sku: items.sku, name: items.name, unit: items.unit, kind: items.kind })
    .from(items).where(and(isNull(items.archivedAt), kinds?.length ? inArray(items.kind, kinds) : undefined))
    .orderBy(asc(items.sku));
}
