/**
 * "O que produzir": transforma os pedidos pagos da pré-venda em um plano de fábrica.
 *
 *   pedidos pagos → itens de estoque (kits abertos) → o que falta além do estoque livre
 *     - pacote que falta: precisa embalar; cada pacote leva 1 figura + a composição (sachê, ficha…)
 *     - figura que falta: precisa imprimir. A quantidade a imprimir é distribuída entre os Guardiões
 *       com MENOS estoque primeiro (blind box equilibrado).
 *   cada figura a imprimir → bandejas pela ficha técnica → horas de máquina e gramas de filamento
 *   e compara com o filamento e os materiais em estoque (o que comprar).
 *
 * Só leitura: nada aqui mexe em estoque.
 */
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { itemComponents, items, presaleLots, printers, printJobs, printProfileFilaments, printProfiles, productionOrders } from "@/server/db/schema";
import { daysBetween, todayIn } from "@/server/lib/dates";
import { runAs, type Actor } from "@/server/modules/access/context";
import { productionDemand } from "@/server/modules/sales/orders";

export const FIGURES_PER_PACK = 1;
export const PRINT_HOURS_PER_DAY = 12;   // conta conservadora para estimar dias (impressora não roda 24 h todo dia)

export async function productionPlan(actor: Actor) {
  const demand = await productionDemand(actor);
  return runAs(actor, "production.read", async (tx, ctx) => {
    const today = todayIn(ctx.timezone);
    const all = await tx.select({
      id: items.id, sku: items.sku, name: items.name, unit: items.unit, kind: items.kind, category: items.category,
      // estoque livre só nas unidades próprias: o que está num ponto de consignado não serve para pedido
      free: sql<string>`coalesce((select sum(b.on_hand - b.reserved) from erp.stock_balances b join erp.units u on u.id = b.unit_id
        where b.item_id = items.id and u.kind <> 'consignacao'), 0)::text`,
      comps: sql<number>`(select count(*)::int from erp.item_components c where c.parent_id = items.id)`,
    }).from(items).where(and(eq(items.stockTracked, true), isNull(items.archivedAt)));
    const byId = new Map(all.map((i) => [i.id, i]));
    // o PCP planeja pela ficha padrão de cada peça (a peça pode ter ficha em mais de uma máquina)
    const profiles = await tx.select().from(printProfiles).where(eq(printProfiles.isDefault, true));
    const prof = new Map(profiles.map((p) => [p.itemId, p]));
    const colorRows = await tx.select().from(printProfileFilaments);
    const colorsOf = (itemId: string) => colorRows.filter((c) => c.profileId === prof.get(itemId)?.id).sort((a, b) => a.slot - b.slot);
    // figuras que vão no pacote: as da categoria "Miniatura" (se houver); brindes como a plaquinha ficam fora
    const products = all.filter((i) => i.kind === "produto" && i.comps === 0).sort((a, b) => a.sku.localeCompare(b.sku));
    const minis = products.filter((i) => i.category === "Miniatura");
    const figures = minis.length ? minis : products;
    const nPrinters = (await tx.select({ n: sql<number>`count(*)::int` }).from(printers).where(isNull(printers.archivedAt)))[0].n;

    // ------------- o que falta, por item de estoque
    const packs: { id: string; sku: string; name: string; needed: number; free: number; missing: number }[] = [];
    const direct = new Map<string, number>();   // figura vendida avulsa que falta
    let figuresForPacks = 0;
    const compNeed = new Map<string, number>();
    const packIds = demand.rows.filter((r) => byId.get(r.id)?.comps).map((r) => r.id);
    const comps = packIds.length ? await tx.select().from(itemComponents).where(inArray(itemComponents.parentId, packIds)) : [];
    for (const r of demand.rows) {
      const it = byId.get(r.id);
      const missing = Math.ceil(Number(r.missing));
      if (it?.comps) {
        packs.push({ id: r.id, sku: r.sku, name: r.name, needed: Number(r.needed), free: Math.max(0, Number(r.free)), missing });
        if (missing > 0) {
          figuresForPacks += missing * FIGURES_PER_PACK;
          for (const c of comps.filter((x) => x.parentId === r.id)) compNeed.set(c.componentId, (compNeed.get(c.componentId) ?? 0) + Number(c.qty) * missing);
        }
      } else if (it && it.kind === "produto" && missing > 0) {
        direct.set(r.id, (direct.get(r.id) ?? 0) + missing);
      }
    }

    // ------------- figuras: estoque livre e quanto imprimir de cada (menor estoque primeiro)
    const freeOf = (id: string) => Math.max(0, Math.floor(Number(byId.get(id)?.free ?? 0)));
    const freeFigures = figures.reduce((a, f) => a + freeOf(f.id), 0);
    const toPrintForPacks = Math.max(0, figuresForPacks - freeFigures);
    const assign = new Map<string, number>(figures.map((f) => [f.id, 0]));
    const candidates = figures.filter((f) => prof.has(f.id));
    const pool = candidates.length ? candidates : figures;
    for (let k = 0; k < toPrintForPacks && pool.length; k++) {
      let best = pool[0];
      for (const f of pool) if (freeOf(f.id) + assign.get(f.id)! < freeOf(best.id) + assign.get(best.id)!) best = f;
      assign.set(best.id, assign.get(best.id)! + 1);
    }
    for (const [id, q] of direct) assign.set(id, (assign.get(id) ?? 0) + q);

    // o que já está em OP aberta (bandejas que faltam × peças boas por bandeja) não precisa de OP nova
    const ops = await tx.select({ id: productionOrders.id, number: productionOrders.number, itemId: productionOrders.itemId, trays: productionOrders.trays,
      perTray: productionOrders.unitsPerTray, good: sql<number>`coalesce((${productionOrders.snapshot}->>'usualGood')::int, ${productionOrders.unitsPerTray})`,
      done: sql<number>`(select count(*)::int from erp.print_jobs j where j.production_order_id = ${productionOrders.id} and j.status = 'lancado')`,
      qty: productionOrders.qtyPlanned,
      goodDone: sql<number>`(select coalesce(sum(j.good), 0)::int from erp.print_jobs j where j.production_order_id = ${productionOrders.id} and j.status = 'lancado')` })
      .from(productionOrders).where(inArray(productionOrders.status, ["aberta", "em_producao"]));
    // o que a OP ainda vai entregar: peças pedidas − boas já feitas (falha não conta)
    const left = (o: (typeof ops)[number]) => Math.max(0, o.qty - o.goodDone);
    const inOp = (itemId: string) => ops.filter((o) => o.itemId === itemId).reduce((a, o) => a + left(o), 0);
    const opsOf = (itemId: string) => ops.filter((o) => o.itemId === itemId).map((o) => ({ id: o.id, number: o.number, trays: o.trays, done: o.done }));
    void printJobs;

    const print = [...assign].filter(([, q]) => q > 0).map(([id, qty]) => {
      const f = byId.get(id)!;
      const p = prof.get(id);
      const perTray = p ? Math.max(1, p.usualGood ?? p.unitsPerTray) : null;
      const covered = Math.min(qty, inOp(id));
      const toOp = qty - covered;                              // o que ainda precisa de OP
      const trays = perTray ? Math.ceil(toOp / perTray) : null;   // bandejas novas (sem OP ainda)
      const opTrays = ops.filter((o) => o.itemId === id).reduce((a, o) => a + Math.ceil(left(o) / Math.max(1, o.good)), 0);
      const allTrays = trays === null ? null : trays + opTrays;     // tempo e material: novas + as que faltam nas OPs
      // o que carregar na AMS: cada cor da ficha × bandejas
      const cs = colorsOf(id);
      const colors = allTrays ? (cs.length ? cs : p?.filamentItemId ? [{ filamentItemId: p.filamentItemId, grams: p.trayGrams, slot: 1, color: null }] : [])
        .map((c) => ({ slot: c.slot, filamentId: c.filamentItemId, name: byId.get(c.filamentItemId)?.name ?? "?", color: c.color,
          perTray: Number(c.grams), grams: Number(c.grams) * allTrays })) : [];
      return {
        id, sku: f.sku, name: f.name, qty, free: freeOf(id), trays, perTray, colors, covered, toOp, ops: opsOf(id),
        opTrays, allTrays,
        hours: allTrays !== null && p ? allTrays * Number(p.trayHours) : null, grams: allTrays !== null && p ? allTrays * Number(p.trayGrams) : null,
        filamentId: p?.filamentItemId ?? null, filament: p?.filamentItemId ? byId.get(p.filamentItemId)?.name ?? null : null,
      };
    }).sort((a, b) => b.qty - a.qty);

    // ------------- filamento e materiais
    const filNeed = new Map<string, number>();
    for (const p of print) for (const c of p.colors) filNeed.set(c.filamentId, (filNeed.get(c.filamentId) ?? 0) + c.grams);
    // falta do principal coberta pela opção B da ficha não vira compra
    const defaultIds = new Set(profiles.map((p) => p.id));
    const altOf = new Map(colorRows.filter((c) => c.altFilamentItemId && defaultIds.has(c.profileId)).map((c) => [c.filamentItemId, c.altFilamentItemId!]));
    const filament = [...filNeed].map(([id, grams]) => {
      const it = byId.get(id)!;
      const missing = Math.max(0, grams - Number(it.free));
      const alt = altOf.get(id);
      const altItem = alt ? byId.get(alt) : undefined;
      const coveredByAlt = missing > 0 && !!altItem && Number(altItem.free) - (filNeed.get(alt!) ?? 0) >= missing;
      return { id, sku: it.sku, name: it.name, grams, free: Number(it.free), missing: coveredByAlt ? 0 : missing, useAlt: coveredByAlt ? altItem!.name : null };
    });
    const materials = [...compNeed].map(([id, qty]) => {
      const it = byId.get(id);
      return { id, sku: it?.sku ?? "?", name: it?.name ?? "?", unit: it?.unit ?? "un", qty, free: Number(it?.free ?? 0), missing: Math.max(0, qty - Number(it?.free ?? 0)) };
    }).sort((a, b) => b.missing - a.missing);

    const totals = {
      packsToMake: packs.reduce((a, p) => a + p.missing, 0),
      figuresToPrint: print.reduce((a, p) => a + p.qty, 0),
      trays: print.reduce((a, p) => a + (p.allTrays ?? 0), 0),
      newTrays: print.reduce((a, p) => a + (p.trays ?? 0), 0),
      hours: print.reduce((a, p) => a + (p.hours ?? 0), 0),
      grams: print.reduce((a, p) => a + (p.grams ?? 0), 0),
      noProfile: print.filter((p) => p.trays === null).map((p) => p.sku),
    };
    const days = nPrinters && totals.hours ? Math.ceil(totals.hours / (nPrinters * PRINT_HOURS_PER_DAY)) : 0;

    // ------------- prazo: o próximo envio de lote com pedido pendente
    const lots = await tx.select({ name: presaleLots.name, shipsOn: presaleLots.shipsOn }).from(presaleLots)
      .where(and(isNull(presaleLots.closedAt), sql`${presaleLots.shipsOn} is not null and ${presaleLots.shipsOn} >= ${today}::date`))
      .orderBy(presaleLots.shipsOn).limit(1);
    const deadline = lots[0]?.shipsOn ? { lot: lots[0].name, on: lots[0].shipsOn, days: daysBetween(today, lots[0].shipsOn) } : null;

    // ------------- estoque de figuras (para equilibrar mesmo sem pedido)
    const figureStock = figures.map((f) => ({ id: f.id, sku: f.sku, name: f.name, free: freeOf(f.id), hasProfile: prof.has(f.id), inOp: inOp(f.id) }));
    // pacotes prontos (itens montados com componentes e controle de estoque, ex.: PACOTE-ORIGEM)
    const packStock = all.filter((i) => i.comps > 0).map((i) => ({ id: i.id, sku: i.sku, name: i.name, free: Math.max(0, Number(i.free)) }));

    return {
      today, orders: demand.orders, packs, figuresForPacks, freeFigures, print, filament, materials, totals,
      printers: nPrinters, hoursPerDay: PRINT_HOURS_PER_DAY, days, deadline, figureStock, packStock,
      late: !!(deadline && days > deadline.days),
    };
  });
}

type PlanLike = { figureStock: { id: string; name: string; free: number; hasProfile: boolean; inOp: number }[]; print: { id: string; qty: number; covered: number }[] };

/**
 * Próxima bandeja: primeiro o que pedido pago pede e ainda não está em OP; depois a figura com menos estoque
 * (livre + o que falta nas OPs + o que está na máquina), para a caixa surpresa ficar equilibrada.
 */
export function suggestNextTrays(plan: PlanLike, printingNow: Map<string, number>, limit = 3) {
  return plan.figureStock.filter((f) => f.hasProfile).map((f, order) => {
    const p = plan.print.find((x) => x.id === f.id);
    const orders = p ? Math.max(0, p.qty - p.covered - (printingNow.get(f.id) ?? 0)) : 0;
    const level = f.free + f.inOp + (printingNow.get(f.id) ?? 0);
    return { id: f.id, name: f.name, free: f.free, orders, level, order,
      why: orders > 0 ? `pedidos precisam de ${orders}` : f.inOp ? `${f.free} em estoque · ${f.inOp} em OP` : `${f.free} em estoque` };
  }).filter((s) => s.orders > 0 || !printingNow.has(s.id))   // já está na máquina: só volta se os pedidos ainda pedirem mais
    .sort((a, b) => b.orders - a.orders || a.level - b.level || a.order - b.order).slice(0, limit);
}
