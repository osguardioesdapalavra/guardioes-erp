/**
 * Ordem de produção (OP): o PCP emite, o operador executa.
 *
 *   emitir  → número OP-0001, peça, bandejas, impressora; guarda a ficha do momento (cores e gramas por bandeja)
 *   folha   → o que carregar na AMS (cor 1…N: filamento, gramas por bandeja, total da OP, estoque)
 *   apontar → cada bandeja lançada com a OP vira "em produção"; ao completar as bandejas, "concluída"
 *   cancelar/concluir à mão quando o PCP decidir.
 *   automática → bandeja iniciada sem OP ganha uma OP própria (snapshot.auto), que fecha quando a bandeja sai.
 */
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import type { Tx } from "@/server/db/client";
import { items, printers, printJobs, printProfileFilaments, printProfiles, productionOrders, type OpSnapshot } from "@/server/db/schema";
import { DomainError } from "@/server/lib/errors";
import { audit } from "@/server/modules/audit/audit";
import { runAs, type Actor, type TenantCtx } from "@/server/modules/access/context";
import { parseOrThrow } from "@/server/modules/identity/identity";

export const OP_STATUS: Record<string, string> = { aberta: "Aberta", em_producao: "Em produção", concluida: "Concluída", cancelada: "Cancelada" };
export const formatOp = (n: number) => `OP-${String(n).padStart(4, "0")}`;

export const opSchema = z.object({
  itemId: z.uuid("Escolha a peça."),
  trays: z.coerce.number().int("Bandejas inteiras.").min(1, "Pelo menos 1 bandeja.").max(500).optional(),
  /** quantas peças boas a OP quer (livre: a ficha diz 21 por bandeja, a OP pode pedir 10). Sem isso, bandejas × boas da ficha. */
  pieces: z.union([z.literal(""), z.coerce.number().int("Peças inteiras.").min(1, "Pelo menos 1 peça.").max(10000)]).optional().transform((v) => (v === "" ? undefined : v)),
  printerId: z.string().optional().transform((v) => v || null).pipe(z.uuid().nullable()),
  dueOn: z.string().optional().transform((v) => v || null).pipe(z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida.").nullable()),
  notes: z.string().trim().max(500).optional().transform((v) => v || null),
});

async function nextOpNumber(tx: Tx, orgId: string) {
  const [r] = await tx.execute(sql`
    insert into erp.org_counters (org_id, key, value) values (${orgId}, 'op', 1)
    on conflict (org_id, key) do update set value = erp.org_counters.value + 1
    returning value::int as value`) as unknown as [{ value: number }];
  return r.value;
}

export async function createProductionOrder(actor: Actor, input: z.input<typeof opSchema>) {
  const d = parseOrThrow(opSchema, input);
  if (!d.trays && !d.pieces) throw new DomainError("validation", "Diga quantas peças (ou bandejas) produzir.", { pieces: "Quantas peças?" });
  return runAs(actor, "production.plan", async (tx, ctx) => (await createOpTx(tx, ctx, actor.ip ?? null, d))!);
}

/** Emite a OP com a ficha técnica de agora. auto: nasceu de uma bandeja sem OP (sem ficha, não emite: devolve null). */
async function createOpTx(tx: Tx, ctx: TenantCtx, ip: string | null, d: z.output<typeof opSchema>, auto = false) {
  const [it] = await tx.select().from(items).where(eq(items.id, d.itemId));
  if (!it) { if (auto) return null; throw new DomainError("not_found", "Peça não encontrada."); }   // auto: quem chamou valida a peça
  // a ficha da máquina escolhida; sem máquina (ou sem ficha nela), a ficha padrão da peça
  const all = await tx.select().from(printProfiles).where(eq(printProfiles.itemId, d.itemId));
  const p = (d.printerId ? all.find((x) => x.printerId === d.printerId) : undefined) ?? all.find((x) => x.isDefault) ?? all[0];
  if (!p) {
    if (auto) return null;
    throw new DomainError("invalid_state", `${it.name} ainda não tem ficha técnica: cadastre em Produção › Cadastros.`, { itemId: "Sem ficha técnica." });
  }
  const cs = await tx.select({ c: printProfileFilaments, sku: items.sku, name: items.name }).from(printProfileFilaments)
    .innerJoin(items, eq(items.id, printProfileFilaments.filamentItemId)).where(eq(printProfileFilaments.profileId, p.id)).orderBy(asc(printProfileFilaments.slot));
  const printerId = d.printerId ?? p.printerId;
  const [pr] = printerId ? await tx.select().from(printers).where(eq(printers.id, printerId)) : [];
  const altIds = cs.map(({ c }) => c.altFilamentItemId).filter((x): x is string => !!x);
  const alts = altIds.length ? await tx.select({ id: items.id, sku: items.sku, name: items.name }).from(items).where(inArray(items.id, altIds)) : [];
  const snapshot: OpSnapshot = {
    itemSku: it.sku, itemName: it.name, printerName: pr?.name ?? null, trayHours: p.trayHours, trayGrams: p.trayGrams, usualGood: p.usualGood, notes: p.notes,
    colors: cs.map(({ c, sku, name }) => {
      const a = alts.find((x) => x.id === c.altFilamentItemId);
      return { slot: c.slot, filamentItemId: c.filamentItemId, sku, name, color: c.color, grams: c.grams, alt: a ? { filamentItemId: a.id, sku: a.sku, name: a.name } : null };
    }),
    ...(auto ? { auto: true } : {}),
  };
  // peças pedidas → bandejas estimadas pelas boas da ficha
  const trays = d.trays ?? Math.max(1, Math.ceil(d.pieces! / Math.max(1, p.usualGood ?? p.unitsPerTray)));
  const number = await nextOpNumber(tx, ctx.orgId);
  const [op] = await tx.insert(productionOrders).values({
    orgId: ctx.orgId, number, itemId: it.id, printerId: pr?.id ?? null, trays, unitsPerTray: p.unitsPerTray,
    qtyPlanned: d.pieces ?? trays * (p.usualGood ?? p.unitsPerTray), dueOn: d.dueOn, snapshot, notes: d.notes, createdBy: ctx.userId,
  }).returning();
  await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "production_order.created", entityType: "production_order", entityId: op.id,
    data: { number, item: it.sku, trays, pieces: d.pieces ?? null, ...(auto ? { automatica: true } : {}) }, ip });
  return op;
}

/**
 * Toda bandeja de produção pertence a uma OP: usa a OP aberta mais antiga da peça (a que o PCP emitiu)
 * ou emite uma automática só para esta bandeja. Peça sem ficha técnica segue sem OP.
 */
export async function ensureOpTx(tx: Tx, ctx: TenantCtx, ip: string | null, a: { itemId: string; printerId: string; pieces: number }) {
  const [open] = await tx.select({ id: productionOrders.id }).from(productionOrders)
    .where(and(eq(productionOrders.itemId, a.itemId), inArray(productionOrders.status, ["aberta", "em_producao"])))
    .orderBy(asc(productionOrders.number)).limit(1);
  if (open) return open.id;
  const op = await createOpTx(tx, ctx, ip, { itemId: a.itemId, printerId: a.printerId, pieces: a.pieces, trays: 1, dueOn: null, notes: null }, true);
  return op?.id ?? null;
}

/** Andamento: bandejas lançadas na OP (não canceladas) e peças boas. */
async function progressTx(tx: Tx, ids: string[]) {
  if (!ids.length) return new Map<string, { trays: number; good: number; planned: number; hours: number }>();
  const rows = await tx.select({ id: printJobs.productionOrderId, trays: sql<number>`count(*)::int`, good: sql<number>`coalesce(sum(${printJobs.good}), 0)::int`,
    planned: sql<number>`coalesce(sum(${printJobs.planned}), 0)::int`, hours: sql<string>`coalesce(sum(${printJobs.hours}), 0)::text` })
    .from(printJobs).where(and(inArray(printJobs.productionOrderId, ids), eq(printJobs.status, "lancado"))).groupBy(printJobs.productionOrderId);
  return new Map(rows.map((r) => [r.id!, { trays: r.trays, good: r.good, planned: r.planned, hours: Number(r.hours) }]));
}

export async function listProductionOrders(actor: Actor, opts: { open?: boolean; limit?: number } = {}) {
  return runAs(actor, "production.read", async (tx) => {
    const rows = await tx.select().from(productionOrders)
      .where(opts.open ? inArray(productionOrders.status, ["aberta", "em_producao"]) : undefined)
      .orderBy(desc(productionOrders.number)).limit(opts.limit ?? 50);
    const prog = await progressTx(tx, rows.map((r) => r.id));
    return rows.map((op) => ({ op, done: prog.get(op.id) ?? { trays: 0, good: 0, planned: 0, hours: 0 } }));
  });
}

/** A OP com a folha do operador: cores × bandejas e o estoque livre de cada filamento hoje. */
export async function getProductionOrder(actor: Actor, id: string) {
  return runAs(actor, "production.read", async (tx) => {
    const [op] = await tx.select().from(productionOrders).where(eq(productionOrders.id, id));
    if (!op) throw new DomainError("not_found", "OP não encontrada.");
    const ids = op.snapshot.colors.flatMap((c) => [c.filamentItemId, ...(c.alt ? [c.alt.filamentItemId] : [])]);
    const stock = ids.length ? await tx.execute(sql`
      select b.item_id as id, coalesce(sum(b.on_hand - b.reserved), 0)::text as free from erp.stock_balances b join erp.units u on u.id = b.unit_id
       where b.item_id in (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)}) and u.kind <> 'consignacao' group by 1`) as unknown as { id: string; free: string }[] : [];
    const prog = (await progressTx(tx, [op.id])).get(op.id) ?? { trays: 0, good: 0, planned: 0, hours: 0 };
    // bandejas que faltam: peças boas que faltam ÷ boas por bandeja da ficha
    const perTray = Math.max(1, op.snapshot.usualGood ?? op.unitsPerTray);
    const remaining = Math.ceil(Math.max(0, op.qtyPlanned - prog.good) / perTray);
    const freeOf = (id: string) => Number(stock.find((s) => s.id === id)?.free ?? 0);
    const colors = op.snapshot.colors.map((c) => {
      const free = freeOf(c.filamentItemId);
      const need = Number(c.grams) * remaining;
      const missing = Math.max(0, need - free);
      const altFree = c.alt ? freeOf(c.alt.filamentItemId) : 0;
      // falta o principal mas a opção B cobre: o operador usa a B
      const useAlt = missing > 0 && !!c.alt && altFree >= need;
      return { ...c, perTray: Number(c.grams), total: Number(c.grams) * op.trays, need, free, missing: useAlt ? 0 : missing, altFree, useAlt };
    });
    const jobs = await tx.select().from(printJobs).where(eq(printJobs.productionOrderId, op.id)).orderBy(asc(printJobs.number));
    return { op, colors, done: prog, remaining, jobs };
  });
}

export async function setProductionOrderStatus(actor: Actor, id: string, status: "concluida" | "cancelada" | "aberta") {
  return runAs(actor, "production.plan", async (tx, ctx) => {
    const [op] = await tx.select().from(productionOrders).where(eq(productionOrders.id, id)).for("update");
    if (!op) throw new DomainError("not_found", "OP não encontrada.");
    if (status === "cancelada" && op.status === "concluida") throw new DomainError("invalid_state", "OP concluída não se cancela: reabra antes.");
    const next = status === "aberta" ? ((await progressTx(tx, [id])).get(id)?.trays ? "em_producao" : "aberta") : status;
    await tx.update(productionOrders).set({ status: next, closedAt: next === "concluida" || next === "cancelada" ? new Date() : null }).where(eq(productionOrders.id, id));
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: `production_order.${next}`, entityType: "production_order", entityId: id,
      data: { number: op.number }, ip: actor.ip });
  });
}

/** Chamado ao lançar/cancelar bandeja de uma OP: em produção, concluída ao completar as bandejas, de volta se cancelar. */
export async function syncOpStatusTx(tx: Tx, opId: string) {
  const [op] = await tx.select().from(productionOrders).where(eq(productionOrders.id, opId)).for("update");
  if (!op || op.status === "cancelada") return;
  // concluída quando as peças boas chegam ao pedido (bandeja que falhou não conta); em produção se já começou alguma
  const prog = (await progressTx(tx, [opId])).get(opId);
  const [{ running }] = await tx.execute(sql`select count(*)::int as running from erp.print_jobs where production_order_id = ${opId} and status = 'imprimindo'`) as unknown as [{ running: number }];
  const done = (prog?.good ?? 0) >= op.qtyPlanned || (!!op.snapshot.auto && (prog?.trays ?? 0) > 0 && running === 0);
  const status = done ? "concluida" : (prog?.trays ?? 0) > 0 || running > 0 ? "em_producao" : "aberta";
  if (status !== op.status) await tx.update(productionOrders).set({ status, closedAt: status === "concluida" ? new Date() : null }).where(eq(productionOrders.id, opId));
}
