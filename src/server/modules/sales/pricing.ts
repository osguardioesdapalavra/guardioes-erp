/**
 * Tabelas de preço (Configurações › Tabelas de preço).
 *
 * - "catalogo": vale o preço do catálogo (Varejo: site, marketplaces, venda direta).
 * - "faixas": preço por PACOTINHO conforme o total de pacotinhos do pedido (Revenda: 30+, 60+, 100+).
 *   Abaixo da primeira faixa vale o catálogo. Um kit de 3 conta 3 pacotinhos e custa 3 × o preço da faixa.
 * O Daniel edita as faixas quando negociar; cada cliente aponta para uma tabela e o pedido pode trocar.
 */
import { and, asc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import type { Tx } from "@/server/db/client";
import { priceTables, type PriceTier } from "@/server/db/schema";
import { DomainError } from "@/server/lib/errors";
import { parseMoney, toDecimalString, type Cents } from "@/server/lib/money";
import { audit } from "@/server/modules/audit/audit";
import { runAs, type Actor } from "@/server/modules/access/context";
import { parseOrThrow } from "@/server/modules/identity/identity";

/** Preço por pacotinho da faixa que vale para esse total (a maior faixa alcançada), ou null = catálogo. */
export function tierPrice(tiers: PriceTier[], packs: number): Cents | null {
  const hit = [...tiers].sort((a, b) => b.minQty - a.minQty).find((t) => packs >= t.minQty);
  return hit ? parseMoney(hit.price) : null;
}

/** Tabelas que toda organização tem: criadas na primeira vez que alguém precisa delas. */
export async function ensurePriceTablesTx(tx: Tx, orgId: string) {
  const rows = await tx.select().from(priceTables).where(isNull(priceTables.archivedAt)).orderBy(asc(priceTables.name));
  if (rows.length) return rows;
  await tx.insert(priceTables).values([
    { orgId, name: "Varejo", mode: "catalogo", tiers: [], isDefault: true, notes: "Preço do catálogo (site, marketplaces, venda direta)." },
    { orgId, name: "Revenda", mode: "faixas", tiers: [{ minQty: 30, price: "25.90" }, { minQty: 60, price: "23.90" }, { minQty: 100, price: "19.90" }],
      notes: "Preço por pacotinho conforme o total do pedido. Abaixo da primeira faixa vale o preço do catálogo." },
  ]).onConflictDoNothing();
  return tx.select().from(priceTables).where(isNull(priceTables.archivedAt)).orderBy(asc(priceTables.name));
}

export async function listPriceTables(actor: Actor) {
  return runAs(actor, "sales.read", (tx, ctx) => ensurePriceTablesTx(tx, ctx.orgId));
}

const tierSchema = z.object({
  minQty: z.coerce.number().int("Quantidade inteira.").min(1, "A partir de 1.").max(100000),
  price: z.union([z.string(), z.number()]).transform((v, c) => {
    try { const x = parseMoney(v); if (x <= 0n) throw new Error(); return toDecimalString(x); }
    catch { c.addIssue({ code: "custom", message: "Preço da faixa inválido." }); return z.NEVER; }
  }),
});

export const priceTableSchema = z.object({
  name: z.string().trim().min(2, "Dê um nome (ex.: Revenda, Promocional).").max(60),
  mode: z.enum(["catalogo", "faixas"]).default("faixas"),
  tiers: z.array(tierSchema).max(12).default([]),
  isDefault: z.boolean().default(false),
  notes: z.string().trim().max(500).optional().transform((v) => v || null),
}).superRefine((d, c) => {
  if (d.mode === "faixas" && !d.tiers.length) c.addIssue({ code: "custom", path: ["tiers"], message: "Informe pelo menos uma faixa." });
  const qs = d.tiers.map((t) => t.minQty);
  if (new Set(qs).size !== qs.length) c.addIssue({ code: "custom", path: ["tiers"], message: "Duas faixas com a mesma quantidade." });
}).transform((d) => ({ ...d, tiers: d.mode === "faixas" ? [...d.tiers].sort((a, b) => a.minQty - b.minQty) : [] }));

/** Cria (sem id) ou altera uma tabela. Pedidos já feitos não mudam: o preço fica gravado no pedido. */
export async function savePriceTable(actor: Actor, id: string | null, input: z.input<typeof priceTableSchema>) {
  const d = parseOrThrow(priceTableSchema, input);
  return runAs(actor, "sales.manage", async (tx, ctx) => {
    await ensurePriceTablesTx(tx, ctx.orgId);
    if (d.isDefault) await tx.update(priceTables).set({ isDefault: false }).where(and(eq(priceTables.isDefault, true), isNull(priceTables.archivedAt)));
    let row;
    try {
      row = id
        ? (await tx.transaction(async (sp) => sp.update(priceTables).set(d).where(eq(priceTables.id, id)).returning()))[0]
        : (await tx.transaction(async (sp) => sp.insert(priceTables).values({ ...d, orgId: ctx.orgId }).returning()))[0];
    } catch (e) {
      const x = e as { code?: string; cause?: { code?: string } };
      if (x?.code === "23505" || x?.cause?.code === "23505") throw new DomainError("conflict", "Já existe uma tabela com esse nome.");
      throw e;
    }
    if (!row) throw new DomainError("not_found", "Tabela não encontrada.");
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: id ? "price_table.updated" : "price_table.created",
      entityType: "price_table", entityId: row.id, data: { name: d.name, mode: d.mode, tiers: d.tiers }, ip: actor.ip });
    return row;
  });
}
