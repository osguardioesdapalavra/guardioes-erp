/**
 * Formação de preço e custos de produção.
 *   - realBase: lê os números REAIS do sistema (filamento, fichas de bandeja, impressoras, pacotinho, ficha, falha real,
 *     vendas do Mercado Livre, despesas fixas) e monta o cenário de partida da simulação.
 *   - cenários: o Daniel salva simulações com nome. Simular não mexe em estoque, catálogo nem financeiro.
 * Contas em calc.ts (puro, também roda no navegador).
 */
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import type { Tx } from "@/server/db/client";
import { items, pricingScenarios } from "@/server/db/schema";
import { todayIn } from "@/server/lib/dates";
import { DomainError } from "@/server/lib/errors";
import { audit } from "@/server/modules/audit/audit";
import { runAs, type Actor } from "@/server/modules/access/context";
import { parseOrThrow } from "@/server/modules/identity/identity";
import { monthResultTx } from "@/server/modules/insights/finance-insights";
import { packsOf } from "@/server/modules/sales/orders";
import { DEFAULT_RATES, DEFAULT_ROUTE, SELLER_CHANNELS, defaultChannels, packCost, simplesRate, type Costs, type Offer, type Scenario } from "./calc";

const n = (v: unknown, d = 0) => { const x = Number(v); return Number.isFinite(x) ? x : d; };
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const r = (x: number, k = 2) => Math.round(x * 10 ** k) / 10 ** k;
const shiftMonth = (m: string, k: number) => {
  const [y, mo] = m.split("-").map(Number);
  const d = new Date(Date.UTC(y, mo - 1 + k, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};

type Q<T> = T[];
const q = async <T>(tx: Tx, s: ReturnType<typeof sql>) => (await tx.execute(s)) as unknown as Q<T>;

/** custo por Guardião, por ficha de bandeja padrão (para Produção › Custos e para o cenário real) */
async function pieceCostsTx(tx: Tx, kwh: number) {
  const rows = await q<{ sku: string; name: string; units: number; good: number | null; grams: string; hours: string; gramCost: string | null;
    printer: string | null; price: string | null; life: number | null; watts: number | null; maint: string | null; avgCost: string | null }>(tx, sql`
    select i.sku, i.name, p.units_per_tray as units, p.usual_good as good, p.tray_grams::text as grams, p.tray_hours::text as hours,
           (select (sum(f.grams * coalesce(fi.avg_cost, fi.cost_ref)) / nullif(sum(f.grams), 0))::text
              from erp.print_profile_filaments f join erp.items fi on fi.id = f.filament_item_id where f.profile_id = p.id) as "gramCost",
           pr.name as printer, pr.purchase_price::text as price, pr.life_hours as life, pr.power_watts as watts, pr.maintenance_per_hour::text as maint,
           i.avg_cost::text as "avgCost"
      from erp.print_profiles p join erp.items i on i.id = p.item_id
      left join erp.printers pr on pr.id = p.printer_id
     where p.is_default and i.archived_at is null
     order by i.sku`);
  const printers = await q<{ price: string; life: number; watts: number; maint: string }>(tx, sql`
    select purchase_price::text as price, life_hours as life, power_watts as watts, maintenance_per_hour::text as maint from erp.printers where archived_at is null`);
  const fallback = printers.length === 1 ? printers[0] : null;
  return rows.map((x) => {
    const pr = x.price !== null ? { price: x.price, life: x.life!, watts: x.watts!, maint: x.maint! } : fallback;
    const good = x.good ?? x.units;
    const hours = n(x.hours);
    const filament = x.gramCost !== null ? n(x.grams) * n(x.gramCost) : null;
    const machineH = pr ? n(pr.price) / Math.max(pr.life, 1) + n(pr.maint) : null;
    const energyH = pr ? (pr.watts / 1000) * kwh : null;
    const trayMachine = machineH !== null ? hours * machineH : null;
    const trayEnergy = energyH !== null ? hours * energyH : null;
    const fail = x.units > 0 ? 1 - good / x.units : 0;
    const perGood = (v: number | null) => (v === null || good <= 0 ? null : v / good);
    const total = filament !== null && trayMachine !== null ? perGood(filament + trayMachine! + trayEnergy!) : null;
    // a falha já está embutida (bandeja ÷ peças boas); separa só para mostrar quanto pesa
    const ideal = filament !== null && trayMachine !== null && x.units > 0 ? (filament + trayMachine! + trayEnergy!) / x.units : null;
    return {
      sku: x.sku, name: x.name, printer: x.printer, units: x.units, good, failPct: r(fail * 100, 1),
      gramsPerPiece: r(n(x.grams) / Math.max(x.units, 1), 1), minutesPerPiece: Math.round((hours * 60) / Math.max(x.units, 1)),
      filament: perGood(filament), machine: perGood(trayMachine), energy: perGood(trayEnergy),
      failure: total !== null && ideal !== null ? total - ideal : null, total, avgCost: x.avgCost !== null ? n(x.avgCost) : null,
    };
  });
}

export async function realBaseTx(tx: Tx, orgId: string, tz: string) {
  const [params] = await q<{ kwh: string; labor: string; clean: string; pack: string; salary: string | null; charges: string; hours: string }>(tx, sql`
    select energy_kwh_price::text as kwh, labor_hour_cost::text as labor, clean_minutes::text as clean, pack_minutes::text as pack,
           labor_salary::text as salary, labor_charges_pct::text as charges, labor_hours_month::text as hours
      from erp.production_params where org_id = ${orgId}`);
  const kwh = n(params?.kwh), hourValue = n(params?.labor);
  const pieces = await pieceCostsTx(tx, kwh);

  const [fil] = await q<{ g: string | null }>(tx, sql`
    select avg(avg_cost)::text as g from erp.items where kind = 'materia_prima' and unit = 'g' and avg_cost is not null and archived_at is null`);
  const printers = await q<{ price: string; life: number; watts: number; maint: string }>(tx, sql`
    select purchase_price::text as price, life_hours as life, power_watts as watts, maintenance_per_hour::text as maint from erp.printers where archived_at is null`);

  // falha real dos últimos 6 meses (apontamentos lançados)
  const [fail] = await q<{ planned: number | null; good: number | null }>(tx, sql`
    select sum(planned)::int as planned, sum(good)::int as good from erp.print_jobs
     where status = 'lancado' and created_at > now() - interval '180 days'`);
  const realFail = fail?.planned ? r((1 - n(fail.good) / fail.planned) * 100, 1) : null;

  // o pacote: produto com composição (sachê/ficha); a figura sorteada entra pela média dos Guardiões
  const packRows = await q<{ id: string; sku: string; name: string; avg: string | null }>(tx, sql`
    select i.id, i.sku, i.name, i.avg_cost::text as avg from erp.items i
     where i.kind = 'produto' and i.archived_at is null and exists (select 1 from erp.item_components c where c.parent_id = i.id)
     order by i.sku limit 1`);
  const pack = packRows[0] ?? null;
  const comps = pack ? await q<{ sku: string; name: string; kind: string; qty: string; avg: string | null }>(tx, sql`
    select c.sku, c.name, c.kind::text as kind, ic.qty::text as qty, c.avg_cost::text as avg
      from erp.item_components ic join erp.items c on c.id = ic.component_id where ic.parent_id = ${pack.id}`) : [];
  const sachet = comps.filter((c) => c.kind === "embalagem").reduce((a, c) => a + n(c.avg) * n(c.qty), 0);
  const card = comps.filter((c) => c.kind !== "embalagem").reduce((a, c) => a + n(c.avg) * n(c.qty), 0);
  // tempo real anotado nas embalagens (só para conferir; o cálculo usa o tempo dos parâmetros)
  const [packTime] = await q<{ m: string | null }>(tx, sql`
    select (sum(minutes) / nullif(sum(qty), 0))::text as m from erp.pack_jobs where minutes is not null and status = 'lancado'`);
  // pacotes por mês (média dos últimos 3 meses): para ver quanto o salário pesa em cada pacote no volume de hoje
  const [vol] = await q<{ m: string | null }>(tx, sql`
    select (sum(qty) / 3.0)::text as m from erp.pack_jobs where status = 'lancado' and packed_on > (now() - interval '3 months')::date`);
  const [ship] = await q<{ v: string | null }>(tx, sql`
    select avg(avg_cost)::text as v from erp.items where kind = 'embalagem' and avg_cost is not null and archived_at is null
       and (sku ilike '%ENVIO%' or name ilike '%envio%')`);

  const priced = pieces.filter((p) => p.total !== null);
  const costs: Costs = {
    filamentKg: r(n(fil?.g) * 1000, 2),
    gramsPerPiece: r(avg(pieces.map((p) => p.gramsPerPiece)), 1),
    minutesPerPiece: Math.round(avg(pieces.map((p) => p.minutesPerPiece))),
    printerHour: r(avg(printers.map((p) => n(p.price) / Math.max(p.life, 1) + n(p.maint))), 4),
    printerWatts: Math.round(avg(printers.map((p) => p.watts))),
    kwh,
    failPct: Math.max(realFail ?? 0, 10),
    sachet: r(sachet, 2), card: r(card, 2),
    cleanMinutes: params ? n(params.clean) : 2, packMinutes: params ? n(params.pack) : 1, hourValue,
    shipPack: r(n(ship?.v), 2),
  };

  // ofertas: os kits do catálogo (1, 3, 6 pacotes…) com o preço do site; ML pelo preço real vendido; revenda pela tabela
  const kits = await tx.select({ id: items.id, sku: items.sku, name: items.name, price: items.price }).from(items)
    .where(and(eq(items.kind, "kit"), isNull(items.archivedAt))).orderBy(asc(items.sku));
  const packs = await packsOf(tx, kits.map((k) => k.id));
  const mlPrices = await q<{ id: string; p: string }>(tx, sql`
    select oi.item_id as id, mode() within group (order by oi.unit_price)::text as p
      from erp.order_items oi join erp.orders o on o.id = oi.order_id
     where o.channel = 'mercado_livre' and o.status <> 'cancelado' group by 1`);
  const [rev] = await q<{ tiers: { price: string; minQty: number }[] | null }>(tx, sql`
    select tiers from erp.price_tables where archived_at is null and mode = 'faixas' order by is_default desc, created_at limit 1`);
  const revPack = rev?.tiers?.length ? Math.max(...rev.tiers.map((t) => n(t.price))) : null;
  const channels = defaultChannels();
  const offers: Offer[] = kits.filter((k) => (packs.get(k.id) ?? 0) > 0).map((k) => {
    const nPacks = packs.get(k.id)!;
    const site = k.price !== null ? n(k.price) : null;
    const ml = mlPrices.find((m) => m.id === k.id);
    const prices: Record<string, number | null> = {};
    for (const c of channels) {
      prices[c.key] = c.key === "mercado_livre" ? (ml ? n(ml.p) : site)
        : c.key === "revenda" || c.key === "consignacao" ? (revPack !== null ? r(revPack * nPacks) : null)
        : site;
    }
    return { key: k.sku, label: nPacks === 1 ? "1 pacote" : `${nPacks} pacotes`, packs: nPacks, prices };
  });

  // Mercado Livre: médias reais (tarifa % e envio por unidade do anúncio, abaixo e acima de R$ 79)
  const ml = await q<{ preco: string; un: string; tv: string; te: string; tipo: string | null }>(tx, sql`
    select price_detail->>'preco' as preco, coalesce(price_detail->>'unidades', '1') as un, price_detail->>'tarifaVenda' as tv,
           price_detail->>'tarifaEnvio' as te, price_detail->>'tipoAnuncio' as tipo
      from erp.orders where channel = 'mercado_livre' and status <> 'cancelado' and price_detail ? 'tarifaVenda'`);
  const unitPrice = (x: (typeof ml)[number]) => n(x.preco) / Math.max(n(x.un, 1), 1);
  const pctOf = (xs: typeof ml) => (xs.length ? r(avg(xs.map((x) => (n(x.tv) / Math.max(n(x.preco), 0.01)) * 100)), 1) : null);
  const shipOf = (xs: typeof ml) => (xs.length ? r(avg(xs.map((x) => n(x.te) / Math.max(n(x.un, 1), 1))), 2) : null);
  const classic = ml.filter((x) => (x.tipo ?? "").toLowerCase().startsWith("cl"));
  const mlReal = {
    count: ml.length,
    classicPct: pctOf(classic), premiumPct: pctOf(ml.filter((x) => !classic.includes(x))),
    shipBelow79: shipOf(ml.filter((x) => unitPrice(x) < 79)), shipFrom79: shipOf(ml.filter((x) => unitPrice(x) >= 79)),
    multiUnit: ml.filter((x) => n(x.un, 1) > 1).length,
    received: r(ml.reduce((a, x) => a + n(x.preco) - n(x.tv) - n(x.te), 0)), gross: r(ml.reduce((a, x) => a + n(x.preco), 0)),
  };
  const mlCh = channels.find((c) => c.key === "mercado_livre")!;
  if (mlReal.classicPct !== null) mlCh.tiers = mlCh.tiers.map((t) => ({ ...t, pct: mlReal.classicPct! }));
  if (mlReal.shipBelow79 !== null) mlCh.tiers[0].ship = mlReal.shipBelow79;
  if (mlReal.shipFrom79 !== null && mlCh.tiers[1]) mlCh.tiers[1].ship = mlReal.shipFrom79;

  // comissões reais: média dos vendedores ativos (venda direta, revenda, consignação) e dos Embaixadores ativos (site)
  const [com] = await q<{ seller: string | null; partner: string | null; partnerDisc: string | null }>(tx, sql`
    select (select avg(commission_pct)::text from erp.sellers where active and commission_pct > 0) as seller,
           (select avg(commission_pct)::text from erp.partners where active) as partner,
           (select avg(discount_pct)::text from erp.partners where active) as "partnerDisc"`);
  const sellerAvg = com?.seller !== null && com?.seller !== undefined ? r(n(com.seller), 2) : null;
  const partnerAvg = com?.partner !== null && com?.partner !== undefined ? r(n(com.partner), 2) : null;
  for (const c of channels) {
    if (sellerAvg !== null && SELLER_CHANNELS.includes(c.key)) c.sellerPct = sellerAvg;
    if (c.key === "site_embaixador" && partnerAvg !== null) { c.sellerPct = partnerAvg; c.discountPct = r(n(com!.partnerDisc), 2); }
  }

  // despesas fixas: média dos 3 últimos meses fechados; receita dos últimos 12 meses (para a faixa do Simples)
  const today = todayIn(tz);
  const month = today.slice(0, 7);
  const fixed: number[] = [];
  for (let i = 1; i <= 3; i++) {
    const m = await monthResultTx(tx, tz, shiftMonth(month, -i));
    if (m.fixed > 0n || m.gross > 0n) fixed.push(Number(m.fixed) / 100);
  }
  const [rb] = await q<{ v: string }>(tx, sql`
    select coalesce(sum(total - coalesce(shipping, 0)), 0)::text as v from erp.orders
     where paid_at is not null and status <> 'cancelado' and modality in ('venda', 'faturada') and paid_at > now() - interval '12 months'`);
  const rbt12 = n(rb?.v);

  // etiqueta real (frete grátis do site): média das etiquetas pagas nos últimos 120 dias
  const [lbl] = await q<{ v: string | null; c: number }>(tx, sql`
    select avg(amount)::text as v, count(*)::int as c from erp.fin_entries
     where direction = 'pagar' and status <> 'cancelado' and category = 'Frete de entrega (etiquetas)' and due_on > (now() - interval '120 days')::date`);
  const labelAvg = lbl?.c ? r(n(lbl.v), 2) : null;
  if (labelAvg !== null) for (const c of channels) if (c.freeShip) c.freeShip = { ...c.freeShip, cost: labelAvg };

  const scenario: Scenario = {
    costs, rates: { ...DEFAULT_RATES, fixedMonthly: r(avg(fixed), 2) }, channels, offers, route: { ...DEFAULT_ROUTE },
  };
  return {
    scenario,
    facts: {
      realFail, kwh, hourValue,
      labor: { salary: params?.salary ? n(params.salary) : null, chargesPct: n(params?.charges, 36.4), hoursMonth: n(params?.hours, 176),
        realPackMinutes: packTime?.m ? r(n(packTime.m), 1) : null, packsPerMonth: vol?.m ? Math.round(n(vol.m)) : 0 }, rbt12, simplesNow: simplesRate(rbt12), fixedMonths: fixed.length,
      pack: pack ? { sku: pack.sku, name: pack.name, avgCost: pack.avg !== null ? n(pack.avg) : null, comps: comps.map((c) => ({ ...c, avg: c.avg !== null ? n(c.avg) : null })) } : null,
      guardianAvg: priced.length ? r(avg(priced.map((p) => p.total!)), 2) : null,
      computedPack: r(packCost(costs).total, 2), mlReal, sellerAvg, partnerAvg, labelAvg, labelCount: lbl?.c ?? 0,
    },
    pieces,
  };
}

export type RealBase = Awaited<ReturnType<typeof realBaseTx>>;

export async function productionCosts(actor: Actor) {
  return runAs(actor, "costs.read", (tx, ctx) => realBaseTx(tx, ctx.orgId, ctx.timezone));
}

// ------------------------------------------------------------------ cenários

const num = z.number().finite().min(-1_000_000).max(1_000_000);
const tierSchema = z.object({ from: num.min(0), pct: num.min(0).max(100), fixed: num.min(0), ship: num.min(0) });
const channelSchema = z.object({
  key: z.string().min(1).max(40), label: z.string().min(1).max(60), on: z.boolean(), tiers: z.array(tierSchema).min(1).max(12),
  payPct: num.min(0).max(100), sellerPct: num.min(0).max(100), adsPct: num.min(0).max(100), discountPct: num.min(0).max(100),
  extraPct: num.min(0).max(100), ships: z.boolean(), note: z.string().max(400).optional(),
  route: z.boolean().optional(), freeShip: z.object({ fromPacks: z.number().int().min(0).max(1000), cost: num.min(0) }).nullable().optional(),
});
const routeSchema = z.object({
  kmMonth: num.min(0), perKm: num.min(0), days: num.min(0).max(31), meal: num.min(0), nights: num.min(0).max(31), nightCost: num.min(0), packsMonth: num.min(0),
});
const offerSchema = z.object({
  key: z.string().min(1).max(60), label: z.string().min(1).max(60), packs: z.number().int().min(1).max(1000),
  prices: z.record(z.string(), num.min(0).nullable()),
});
export const scenarioSchema = z.object({
  costs: z.object({
    filamentKg: num.min(0), gramsPerPiece: num.min(0), minutesPerPiece: num.min(0), printerHour: num.min(0), printerWatts: num.min(0),
    kwh: num.min(0), failPct: num.min(0).max(90), sachet: num.min(0), card: num.min(0), cleanMinutes: num.min(0).optional(), packMinutes: num.min(0), hourValue: num.min(0), shipPack: num.min(0),
  }),
  rates: z.object({
    taxPct: num.min(0).max(100), invisiblePct: num.min(0).max(100), warrantyPct: num.min(0).max(100), fixedPct: num.min(0).max(100),
    profitPct: num.min(0).max(100), fixedMonthly: num.min(0),
  }),
  channels: z.array(channelSchema).min(1).max(20),
  offers: z.array(offerSchema).min(1).max(20),
  route: routeSchema.optional(),
});
const saveSchema = z.object({
  id: z.string().uuid().nullish(), name: z.string().trim().min(1, "Dê um nome ao cenário.").max(80), data: scenarioSchema, main: z.boolean().optional(),
});

export async function pricingPage(actor: Actor) {
  return runAs(actor, "costs.read", async (tx, ctx) => {
    const base = await realBaseTx(tx, ctx.orgId, ctx.timezone);
    const scenarios = await tx.select({ id: pricingScenarios.id, name: pricingScenarios.name, data: pricingScenarios.data, isMain: pricingScenarios.isMain, updatedAt: pricingScenarios.updatedAt })
      .from(pricingScenarios).where(isNull(pricingScenarios.archivedAt)).orderBy(sql`${pricingScenarios.isMain} desc`, asc(pricingScenarios.name));
    // cenário salvo antes da limpeza entrar na conta: usa o tempo de limpeza de hoje
    // cenários salvos antes de existir um campo ganham o valor dos dados reais (limpeza, rota, frete grátis)
    const fill = (d: Scenario): Scenario => ({
      ...d,
      costs: d.costs.cleanMinutes === undefined ? { ...d.costs, cleanMinutes: base.scenario.costs.cleanMinutes } : d.costs,
      route: d.route ?? base.scenario.route,
      channels: d.channels.map((c) => {
        const b = base.scenario.channels.find((x) => x.key === c.key);
        if (!b) return c;
        return { ...c, route: c.route ?? b.route, freeShip: c.freeShip === undefined ? b.freeShip : c.freeShip,
          ships: c.route === undefined && b.route ? b.ships : c.ships };
      }),
    });
    return { ...base, scenarios: scenarios.map((s) => ({ ...s, data: scenarioSchema.safeParse(s.data).success ? fill(s.data as unknown as Scenario) : null })) };
  });
}

export async function saveScenario(actor: Actor, input: z.input<typeof saveSchema>) {
  const d = parseOrThrow(saveSchema, input);
  return runAs(actor, "costs.manage", async (tx, ctx) => {
    const clash = await tx.select({ id: pricingScenarios.id }).from(pricingScenarios)
      .where(and(isNull(pricingScenarios.archivedAt), sql`lower(${pricingScenarios.name}) = lower(${d.name})`));
    if (clash.some((c) => c.id !== d.id)) throw new DomainError("validation", "Já existe um cenário com esse nome.", { name: "Escolha outro nome." });
    if (d.main) await tx.update(pricingScenarios).set({ isMain: false }).where(and(eq(pricingScenarios.isMain, true), isNull(pricingScenarios.archivedAt)));
    const data = d.data as unknown as Record<string, unknown>;
    let id = d.id ?? null;
    if (id) {
      const [u] = await tx.update(pricingScenarios).set({ name: d.name, data, ...(d.main ? { isMain: true } : {}), updatedAt: new Date() })
        .where(and(eq(pricingScenarios.id, id), isNull(pricingScenarios.archivedAt))).returning({ id: pricingScenarios.id });
      if (!u) throw new DomainError("not_found", "Cenário não encontrado.");
    } else {
      const [c] = await tx.insert(pricingScenarios).values({ orgId: ctx.orgId, name: d.name, data, isMain: !!d.main, createdBy: ctx.userId })
        .returning({ id: pricingScenarios.id });
      id = c.id;
    }
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: d.id ? "pricing.scenario.update" : "pricing.scenario.create",
      entityType: "pricing_scenario", entityId: id, data: { name: d.name, main: !!d.main }, ip: actor.ip });
    return { id };
  });
}

export async function archiveScenario(actor: Actor, id: string) {
  const sid = parseOrThrow(z.string().uuid(), id);
  return runAs(actor, "costs.manage", async (tx, ctx) => {
    const [u] = await tx.update(pricingScenarios).set({ archivedAt: new Date(), isMain: false })
      .where(and(eq(pricingScenarios.id, sid), isNull(pricingScenarios.archivedAt))).returning({ id: pricingScenarios.id, name: pricingScenarios.name });
    if (!u) throw new DomainError("not_found", "Cenário não encontrado.");
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "pricing.scenario.archive", entityType: "pricing_scenario", entityId: sid, data: { name: u.name }, ip: actor.ip });
    return u;
  });
}
