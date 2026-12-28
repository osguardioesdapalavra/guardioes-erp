/**
 * Produção 3D: impressoras (custo por hora), ficha técnica de bandeja e apontamentos de impressão e embalagem.
 *
 * Regras de custo (obrigatórias, ver db/migrations/0007_producao.sql):
 *   - custo/hora da impressora = preço ÷ vida útil (h) + watts ÷ 1000 × R$/kWh + manutenção/h.
 *     A amortização vive SÓ aqui; nunca volta como despesa fixa.
 *   - bandeja = gramas × custo médio do filamento + horas × custo/hora. Custo da peça = bandeja ÷ peças BOAS.
 *     A falha não ganha linha própria em reais: ela já encarece cada peça boa.
 *   - pacote = componentes da composição (sachê, ficha) + figuras escolhidas, pelo custo médio, + mão de obra opcional.
 */
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import type { Tx } from "@/server/db/client";
import {
  itemComponents, items, packJobInputs, packJobs, printJobFilaments, printJobs, printProfiles, printProfileFilaments, printers, productionOrders, productionParams, units,
} from "@/server/db/schema";
import { microToString, parseMicro, parseMilli, parseScaled, toScaledString, unitCostOf, valueOf, type Micro } from "@/server/lib/cost";

const milliToString = (m: bigint) => toScaledString(m, 3);
const valueOfMilli = (grams: string, unitCost: string) => valueOf(parseMilli(grams), parseMicro(unitCost));
import { todayIn } from "@/server/lib/dates";
import { DomainError, fromPg } from "@/server/lib/errors";
import { divRoundHalfEven, parseMoney, toDecimalString, type Cents } from "@/server/lib/money";
import { audit } from "@/server/modules/audit/audit";
import { runAs, type Actor, type TenantCtx } from "@/server/modules/access/context";
import { parseOrThrow } from "@/server/modules/identity/identity";
import { applyBalance, costIn, costOut, insertMovement } from "@/server/modules/inventory/inventory";
import { ensureOpTx, syncOpStatusTx } from "@/server/modules/production/op";

// ---------------------------------------------------------------- contas (puras, testadas à parte)

/** Custo por hora em micro-reais e suas partes. */
export function hourlyCost(p: { purchasePrice: string; lifeHours: number; powerWatts: number; maintenancePerHour: string }, kwhPrice: string) {
  const amortization = divRoundHalfEven(parseMoney(p.purchasePrice) * 10_000n, BigInt(p.lifeHours));
  const energy = divRoundHalfEven(BigInt(p.powerWatts) * parseMicro(kwhPrice), 1000n);
  const maintenance = parseMicro(p.maintenancePerHour);
  return { amortization, energy, maintenance, total: amortization + energy + maintenance };
}

/** Custo de uma bandeja: filamento + máquina, e o custo de cada peça boa. */
export function trayCost(t: { grams: string; filamentUnitCost: Micro; hours: string; hourly: Micro; good: number }) {
  const filament = valueOf(parseMilli(t.grams), t.filamentUnitCost);
  const machine = valueOf(parseMilli(t.hours), t.hourly);
  const total = filament + machine;
  return { filament, machine, total, unit: t.good > 0 ? unitCostOf(total, BigInt(t.good) * 1000n) : null };
}

// ---------------------------------------------------------------- parâmetros

/** decimal com até 6 casas ("0,34", "1.5", "R$ 2,00") → "0.340000"; vazio = 0 */
const dec = (max = 10) => z.union([z.string(), z.number()]).transform((v, c) => {
  const s = String(v).trim();
  if (!s) return "0.000000";
  try {
    const n = parseScaled(s, 6);
    if (n < 0n) throw new Error();
    return toScaledString(n, 6);
  } catch { c.addIssue({ code: "custom", message: "Número inválido." }); return z.NEVER; }
}).refine((v) => Number(v) <= 10 ** max, "Valor alto demais.");

/** "2.500,50", "2500,5", "2.500" (milhar) ou "2500.5" */
const brNum = (raw: string) => {
  const v = raw.trim();
  if (v.includes(",")) return v.replace(/\./g, "").replace(",", ".");
  return /^\d{1,3}(\.\d{3})+$/.test(v) ? v.replace(/\./g, "") : v;
};
const optDec = (label: string, max: number) => z.union([z.string(), z.number()]).optional()
  .transform((v) => (v === undefined || String(v).trim() === "" ? null : brNum(String(v))))
  .refine((v) => v === null || (Number.isFinite(Number(v)) && Number(v) >= 0 && Number(v) <= max), `${label}: valor inválido.`);
export const paramsSchema = z.object({
  energyKwhPrice: dec(3),
  /** com salário: a hora sai do cálculo; sem salário: vale a hora informada */
  laborHourCost: dec(6).optional().default("0"),
  laborSalary: optDec("Salário", 1_000_000),
  laborChargesPct: optDec("Encargos", 300),
  laborHoursMonth: optDec("Horas por mês", 744),
  cleanMinutes: optDec("Minutos de limpeza", 600),
  packMinutes: optDec("Minutos de embalagem", 600),
}).refine((d) => d.laborHoursMonth === null || Number(d.laborHoursMonth) > 0, { path: ["laborHoursMonth"], message: "Horas por mês: maior que zero." });

/** custo da hora: salário × (1 + encargos) ÷ horas trabalhadas no mês */
export function laborHourFrom(salary: number, chargesPct: number, hoursMonth: number) {
  return hoursMonth > 0 ? Math.round(Number(((salary * (1 + chargesPct / 100) / hoursMonth) * 100).toPrecision(12))) / 100 : 0;
}

export async function getParams(actor: Actor) {
  return runAs(actor, "production.read", (tx, ctx) => paramsTx(tx, ctx.orgId));
}
async function paramsTx(tx: Tx, orgId: string) {
  const [p] = await tx.select().from(productionParams).where(eq(productionParams.orgId, orgId));
  return p ?? { orgId, energyKwhPrice: "0", laborHourCost: "0", laborSalary: null, laborChargesPct: "36.40", laborHoursMonth: "176.0", cleanMinutes: "2.00", packMinutes: "1.00", updatedAt: null };
}

export async function saveParams(actor: Actor, input: z.input<typeof paramsSchema>) {
  const d = parseOrThrow(paramsSchema, input);
  return runAs(actor, "production.plan", async (tx, ctx) => {
    const cur = await paramsTx(tx, ctx.orgId);
    const charges = d.laborChargesPct ?? cur.laborChargesPct, hours = d.laborHoursMonth ?? cur.laborHoursMonth;
    const labor = d.laborSalary !== null
      ? laborHourFrom(Number(d.laborSalary), Number(charges), Number(hours)).toFixed(2)
      : toDecimalString(divRoundHalfEven(parseMicro(d.laborHourCost), 10_000n));
    const v = { energyKwhPrice: d.energyKwhPrice, laborHourCost: labor, laborSalary: d.laborSalary, laborChargesPct: charges, laborHoursMonth: hours,
      cleanMinutes: d.cleanMinutes ?? cur.cleanMinutes, packMinutes: d.packMinutes ?? cur.packMinutes };
    const [p] = await tx.insert(productionParams).values({ orgId: ctx.orgId, ...v })
      .onConflictDoUpdate({ target: productionParams.orgId, set: { ...v, updatedAt: new Date() } })
      .returning();
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "production.params", entityType: "production_params", entityId: ctx.orgId,
      data: v, ip: actor.ip });
    return p;
  });
}

// ---------------------------------------------------------------- impressoras

export const printerSchema = z.object({
  name: z.string().trim().min(1, "Dê um nome (ex.: A1 #1).").max(60),
  model: z.string().trim().max(60).optional().transform((v) => v || null),
  unitId: z.uuid("Escolha a unidade."),
  purchasePrice: z.union([z.string(), z.number()]).transform((v, c) => {
    try { return toDecimalString(parseMoney(String(v || "0"))); } catch { c.addIssue({ code: "custom", message: "Valor inválido." }); return z.NEVER; }
  }),
  lifeHours: z.coerce.number().int("Horas inteiras.").min(1, "Informe a vida útil em horas.").max(1_000_000),
  powerWatts: z.coerce.number().int("Watts inteiros.").min(0).max(100_000),
  maintenancePerHour: dec(3).optional().default("0"),
  notes: z.string().trim().max(300).optional().transform((v) => v || null),
});

export async function listPrinters(actor: Actor) {
  return runAs(actor, "production.read", async (tx, ctx) => {
    const params = await paramsTx(tx, ctx.orgId);
    const rows = await tx.select({ p: printers, unitName: units.name,
      hours: sql<string>`(select coalesce(sum(j.hours), 0)::text from erp.print_jobs j where j.printer_id = printers.id and j.status = 'lancado')`,
    }).from(printers).innerJoin(units, eq(units.id, printers.unitId)).where(isNull(printers.archivedAt)).orderBy(asc(printers.name));
    return { params, printers: rows.map((r) => ({ ...r.p, unitName: r.unitName, usedHours: r.hours, cost: hourlyCost(r.p, params.energyKwhPrice) })) };
  });
}

export async function createPrinter(actor: Actor, input: z.input<typeof printerSchema>) {
  const d = parseOrThrow(printerSchema, input);
  return runAs(actor, "production.plan", async (tx, ctx) => {
    try {
      const [p] = await tx.insert(printers).values({ orgId: ctx.orgId, ...d }).returning();
      await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "printer.created", entityType: "printer", entityId: p.id, data: { name: d.name }, ip: actor.ip });
      return p;
    } catch (e) { fromPg(e, "Já existe impressora com esse nome."); }
  });
}

export async function updatePrinter(actor: Actor, id: string, input: z.input<typeof printerSchema>) {
  const d = parseOrThrow(printerSchema, input);
  return runAs(actor, "production.plan", async (tx, ctx) => {
    try {
      const [p] = await tx.update(printers).set(d).where(eq(printers.id, id)).returning();
      if (!p) throw new DomainError("not_found", "Impressora não encontrada.");
      await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "printer.updated", entityType: "printer", entityId: id, data: d, ip: actor.ip });
      return p;
    } catch (e) { fromPg(e, "Já existe impressora com esse nome."); }
  });
}

// ---------------------------------------------------------------- ficha técnica

const gramsStr = z.union([z.string(), z.number()]).transform((v) => String(v).trim().replace(",", "."))
  .refine((v) => /^\d+(\.\d{1,3})?$/.test(v) && Number(v) > 0, "Gramas: número positivo.");

export const profileSchema = z.object({
  /** ficha que está sendo editada (vazio = nova, ou a ficha desta peça nesta impressora) */
  id: z.string().optional().transform((v) => v || null).pipe(z.uuid().nullable()),
  itemId: z.uuid("Escolha o item."),
  isDefault: z.union([z.boolean(), z.literal("on"), z.literal("")]).optional().transform((v) => v === true || v === "on"),
  filamentItemId: z.string().optional().transform((v) => v || null).pipe(z.uuid().nullable()),
  /** todas as cores da bandeja (AMS): filamento + gramas da bandeja inteira + cor/parte opcional. Com a lista, gramas e filamento principal saem dela. */
  filaments: z.array(z.object({
    itemId: z.uuid("Escolha o filamento."), grams: gramsStr,
    color: z.string().trim().max(60).optional().transform((v) => v || null),
    altItemId: z.string().optional().transform((v) => v || null).pipe(z.uuid().nullable()),   // opção B
  })).max(16).optional(),
  printerId: z.string().optional().transform((v) => v || null).pipe(z.uuid().nullable()),
  unitsPerTray: z.coerce.number().int().min(1, "Peças por bandeja."),
  trayGrams: z.union([z.string(), z.number()]).optional().transform((v) => (v === undefined ? "" : String(v).replace(",", "."))),
  trayHours: z.union([z.string(), z.number()]).transform((v) => String(v).replace(",", ".")).refine((v) => Number(v) > 0, "Horas da bandeja."),
  usualGood: z.union([z.string(), z.number()]).optional().transform((v) => (v === undefined || v === "" ? null : Number(v)))
    .refine((v) => v === null || (Number.isInteger(v) && v > 0), "Peças boas: número inteiro."),
  notes: z.string().trim().max(300).optional().transform((v) => v || null),
}).refine((d) => d.usualGood === null || d.usualGood <= d.unitsPerTray, { path: ["usualGood"], message: "Não pode passar das peças da bandeja." })
  .refine((d) => (d.filaments?.length ?? 0) > 0 || Number(d.trayGrams) > 0, { path: ["trayGrams"], message: "Gramas da bandeja." });

export async function saveProfile(actor: Actor, input: z.input<typeof profileSchema>) {
  const d = parseOrThrow(profileSchema, input);
  return runAs(actor, "production.plan", async (tx, ctx) => {
    const [it] = await tx.select().from(items).where(eq(items.id, d.itemId));
    if (!it || !it.stockTracked) throw new DomainError("validation", "Escolha um item com estoque (a peça impressa).", { itemId: "Item inválido." });
    // cores da bandeja: o mesmo filamento em duas linhas soma; a ordem é a do fatiador (cor 1, 2…)
    const merged: { itemId: string; grams: number; color: string | null; alt: string | null }[] = [];
    for (const f of d.filaments ?? []) {
      const alt = f.altItemId && f.altItemId !== f.itemId ? f.altItemId : null;
      const m = merged.find((x) => x.itemId === f.itemId);
      if (m) { m.grams += Number(f.grams); m.color = m.color ?? f.color; m.alt = m.alt ?? alt; } else merged.push({ itemId: f.itemId, grams: Number(f.grams), color: f.color, alt });
    }
    for (const f of merged) { await assertFilament(tx, f.itemId); if (f.alt) await assertFilament(tx, f.alt); }
    if (!merged.length && d.filamentItemId) await assertFilament(tx, d.filamentItemId);
    const total = merged.length ? merged.reduce((a, f) => a + f.grams, 0) : Number(d.trayGrams);
    const principal = merged.length ? merged.reduce((a, f) => (f.grams > a.grams ? f : a)).itemId : d.filamentItemId;
    const v = { itemId: d.itemId, filamentItemId: principal, printerId: d.printerId, unitsPerTray: d.unitsPerTray,
      trayGrams: total.toFixed(3), trayHours: d.trayHours, usualGood: d.usualGood, notes: d.notes };
    // uma ficha por peça e impressora: edita a escolhida, ou a que já existe nesta máquina, ou cria
    const same = await tx.select().from(printProfiles).where(eq(printProfiles.itemId, d.itemId));
    const editing = d.id ? same.find((x) => x.id === d.id) : undefined;
    if (d.id && !editing) throw new DomainError("not_found", "Ficha não encontrada.");
    const clash = same.find((x) => x.printerId === d.printerId && x.id !== editing?.id);
    if (clash && editing) throw new DomainError("validation", "Esta peça já tem ficha nesta impressora: edite aquela.", { printerId: "Já existe ficha nesta impressora." });
    const target = editing ?? clash;
    const others = same.filter((x) => x.id !== target?.id);
    const isDefault = d.isDefault || !others.some((x) => x.isDefault);
    if (isDefault && others.some((x) => x.isDefault))
      await tx.update(printProfiles).set({ isDefault: false }).where(and(eq(printProfiles.itemId, d.itemId), eq(printProfiles.isDefault, true)));
    const [p] = target
      ? await tx.update(printProfiles).set({ ...v, isDefault, updatedAt: new Date() })
        .where(eq(printProfiles.id, target.id)).returning()
      : await tx.insert(printProfiles).values({ orgId: ctx.orgId, ...v, isDefault }).returning();
    await tx.delete(printProfileFilaments).where(eq(printProfileFilaments.profileId, p.id));
    const lines = merged.length ? merged : principal ? [{ itemId: principal, grams: total, color: null, alt: null }] : [];
    if (lines.length) await tx.insert(printProfileFilaments).values(lines.map((f, i) => ({
      orgId: ctx.orgId, profileId: p.id, itemId: d.itemId, filamentItemId: f.itemId, slot: i + 1, grams: f.grams.toFixed(3), color: f.color, altFilamentItemId: f.alt })));
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "print_profile.saved", entityType: "item", entityId: d.itemId,
      data: { ...v, profileId: p.id, isDefault: p.isDefault, filaments: lines.map((f) => ({ itemId: f.itemId, grams: f.grams.toFixed(3), color: f.color, alt: f.alt })) }, ip: actor.ip });
    return p;
  });
}

/** Cores de cada ficha, na ordem do fatiador. */
async function profileFilamentsTx(tx: Tx) {
  return tx.select({ profileId: printProfileFilaments.profileId, itemId: printProfileFilaments.itemId, filamentItemId: printProfileFilaments.filamentItemId, slot: printProfileFilaments.slot,
    grams: printProfileFilaments.grams, color: printProfileFilaments.color, altFilamentItemId: printProfileFilaments.altFilamentItemId,
    sku: items.sku, name: items.name, avg: items.avgCost, ref: items.costRef })
    .from(printProfileFilaments).innerJoin(items, eq(items.id, printProfileFilaments.filamentItemId)).orderBy(asc(printProfileFilaments.slot));
}

async function assertFilament(tx: Tx, id: string) {
  const [f] = await tx.select().from(items).where(eq(items.id, id));
  if (!f || !f.stockTracked || f.unit !== "g") throw new DomainError("validation", "O filamento precisa ser um item controlado em gramas.", { filamentItemId: "Use um item em gramas." });
  return f;
}

/** Fichas técnicas com o custo estimado por peça boa (cada cor pelo seu custo médio de hoje, impressora padrão). */
export async function deleteProfile(actor: Actor, id: string) {
  return runAs(actor, "production.plan", async (tx, ctx) => {
    const [p] = await tx.select().from(printProfiles).where(eq(printProfiles.id, id));
    if (!p) throw new DomainError("not_found", "Ficha não encontrada.");
    await tx.delete(printProfiles).where(eq(printProfiles.id, id));
    // se era a padrão, outra ficha da mesma peça assume
    if (p.isDefault) {
      const [next] = await tx.select({ id: printProfiles.id }).from(printProfiles).where(eq(printProfiles.itemId, p.itemId)).limit(1);
      if (next) await tx.update(printProfiles).set({ isDefault: true }).where(eq(printProfiles.id, next.id));
    }
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "print_profile.deleted", entityType: "item", entityId: p.itemId,
      data: { profileId: id, printerId: p.printerId }, ip: actor.ip });
  });
}

export async function listProfiles(actor: Actor) {
  return runAs(actor, "production.read", async (tx, ctx) => {
    const params = await paramsTx(tx, ctx.orgId);
    const rows = await tx.select({ pr: printProfiles, sku: items.sku, name: items.name }).from(printProfiles)
      .innerJoin(items, eq(items.id, printProfiles.itemId)).orderBy(asc(items.sku), desc(printProfiles.isDefault));
    const fils = await profileFilamentsTx(tx);
    const altIds = [...new Set(fils.map((f) => f.altFilamentItemId).filter((x): x is string => !!x))];
    const names = new Map((altIds.length ? await tx.select({ id: items.id, name: items.name }).from(items).where(inArray(items.id, altIds)) : []).map((x) => [x.id, x.name]));
    const prs = await tx.select().from(printers).where(isNull(printers.archivedAt));
    return rows.map(({ pr, sku, name }) => {
      const colors = fils.filter((f) => f.profileId === pr.id).map((f) => ({ ...f, gramCost: f.avg ?? f.ref ?? null,
        altName: f.altFilamentItemId ? names.get(f.altFilamentItemId) ?? null : null }));
      const printer = prs.find((x) => x.id === pr.printerId) ?? (prs.length === 1 ? prs[0] : undefined);
      const good = pr.usualGood ?? pr.unitsPerTray;
      // custo por grama ponderado pelas cores (cada uma no seu preço)
      const priced = colors.length > 0 && colors.every((c) => c.gramCost);
      const totalG = colors.reduce((a, c) => a + Number(c.grams), 0);
      const weighted = priced && totalG > 0
        ? colors.reduce((a, c) => a + parseMicro(c.gramCost!) * BigInt(Math.round(Number(c.grams) * 1000)), 0n) / BigInt(Math.round(totalG * 1000))
        : null;
      const est = weighted !== null && printer
        ? trayCost({ grams: pr.trayGrams, filamentUnitCost: weighted, hours: pr.trayHours, hourly: hourlyCost(printer, params.energyKwhPrice).total, good })
        : null;
      return { ...pr, sku, name, colors, filamentSku: colors[0]?.sku ?? null, printerName: printer?.name ?? null,
        gramCost: weighted !== null ? microToString(weighted) : null, estimate: est,
        gramsPerPiece: (Number(pr.trayGrams) / pr.unitsPerTray).toFixed(1), minutesPerPiece: Math.round((Number(pr.trayHours) * 60) / pr.unitsPerTray) };
    });
  });
}

// ---------------------------------------------------------------- apontamento de impressão

const qtyStr = (label: string) => z.union([z.string(), z.number()]).transform((v) => String(v).trim().replace(",", "."))
  .refine((v) => /^\d+(\.\d{1,3})?$/.test(v) && Number(v) > 0, `${label}: número positivo.`);
const dateStr = z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida.");

export const printJobSchema = z.object({
  purpose: z.enum(["producao", "teste"]).default("producao"),
  printerId: z.uuid("Escolha a impressora."),
  itemId: z.union([z.literal(""), z.uuid("Escolha o que foi impresso.")]).optional().transform((v) => v || null),
  testLabel: z.string().trim().max(160).optional().transform((v) => v || null),
  /** vários filamentos na mesma bandeja (AMS): cada um com as suas gramas. Sem a lista, usa filamentItemId + grams. */
  filaments: z.array(z.object({ itemId: z.uuid("Escolha o filamento."), grams: qtyStr("Gramas") })).max(16).optional(),
  filamentItemId: z.union([z.literal(""), z.uuid("Escolha o filamento.")]).optional().transform((v) => v || null),
  unitId: z.uuid("Escolha a unidade."),
  printedOn: dateStr,
  hours: qtyStr("Horas"),
  grams: z.union([z.string(), z.number()]).optional(),
  planned: z.coerce.number().int("Peças inteiras.").min(1, "Peças na bandeja."),
  good: z.coerce.number().int("Peças inteiras.").min(0, "Peças boas."),
  notes: z.string().trim().max(300).optional().transform((v) => v || null),
  productionOrderId: z.string().optional().transform((v) => v || null).pipe(z.uuid().nullable()),   // OP de onde veio a bandeja
}).transform((d, c) => {
  // normaliza para a lista de filamentos (somando linhas repetidas do mesmo filamento)
  let list = d.filaments?.length ? d.filaments : d.filamentItemId ? [{ itemId: d.filamentItemId, grams: String(d.grams ?? "") }] : [];
  const merged = new Map<string, bigint>();
  for (const f of list) {
    let g: bigint;
    try { g = parseMilli(String(f.grams)); } catch { c.addIssue({ code: "custom", path: ["grams"], message: "Gramas inválidas." }); return z.NEVER; }
    if (g <= 0n) { c.addIssue({ code: "custom", path: ["grams"], message: "Informe as gramas de cada filamento." }); return z.NEVER; }
    merged.set(f.itemId, (merged.get(f.itemId) ?? 0n) + g);
  }
  list = [...merged].map(([itemId, g]) => ({ itemId, grams: milliToString(g) }));
  if (!list.length) { c.addIssue({ code: "custom", path: ["filamentItemId"], message: "Escolha o filamento e as gramas." }); return z.NEVER; }
  return { ...d, filaments: list };
}).refine((d) => d.good <= d.planned, { path: ["good"], message: "Boas não pode passar das peças da bandeja." })
  .refine((d) => d.purpose === "teste" || d.itemId, { path: ["itemId"], message: "Escolha a peça impressa." })
  .refine((d) => d.purpose === "producao" || (d.testLabel && d.testLabel.length >= 2), { path: ["testLabel"], message: "Diga o que foi testado (ex.: Plaquinha Fundador v2)." });

async function nextNumber(tx: Tx, orgId: string, key: string) {
  const [r] = await tx.execute(sql`
    insert into erp.org_counters (org_id, key, value) values (${orgId}, ${key}, 1)
    on conflict (org_id, key) do update set value = erp.org_counters.value + 1
    returning value::int as value`) as unknown as [{ value: number }];
  return r.value;
}

/** Custo médio do item (ou o de referência); sem nenhum dos dois não dá para custear. */
async function currentCost(tx: Tx, itemId: string): Promise<{ sku: string; unit: string; cost: string }> {
  const [it] = await tx.select({ sku: items.sku, unit: items.unit, avg: items.avgCost, ref: items.costRef }).from(items).where(eq(items.id, itemId));
  if (!it) throw new DomainError("not_found", "Item não encontrado.");
  const c = it.avg ?? it.ref;
  if (c === null) throw new DomainError("invalid_state", `${it.sku} ainda não tem custo: lance a compra (Compras) ou defina o custo de referência no catálogo.`);
  return { sku: it.sku, unit: it.unit, cost: c };
}

async function moveOut(tx: Tx, ctx: TenantCtx, itemId: string, unitId: string, qty: string, unitLabel: string, reason: string, ref: string, refId: string, unitCost?: string) {
  const bal = await applyBalance(tx, ctx.orgId, itemId, unitId, { onHand: `-${qty}` }, unitLabel);
  await insertMovement(tx, ctx, { itemId, unitId, kind: "saida", qty: `-${qty}`, balanceAfter: bal.on_hand, reason, refType: ref, refId, unitCost: unitCost ?? null });
}
async function moveIn(tx: Tx, ctx: TenantCtx, itemId: string, unitId: string, qty: string, unitLabel: string, unitCost: string, reason: string, ref: string, refId: string) {
  await costIn(tx, itemId, qty, unitCost);
  const bal = await applyBalance(tx, ctx.orgId, itemId, unitId, { onHand: qty }, unitLabel);
  await insertMovement(tx, ctx, { itemId, unitId, kind: "entrada", qty, balanceAfter: bal.on_hand, unitCost, reason, refType: ref, refId });
}

export async function recordPrint(actor: Actor, input: z.input<typeof printJobSchema>) {
  const d = parseOrThrow(printJobSchema, input);
  return runAs(actor, "production.execute", async (tx, ctx) => {
    if (d.purpose === "producao" && d.itemId && !d.productionOrderId) {
      d.productionOrderId = await ensureOpTx(tx, ctx, actor.ip ?? null, { itemId: d.itemId, printerId: d.printerId, pieces: d.planned });
    }
    return postPrintTx(tx, ctx, actor, d);
  });
}

type ParsedPrint = z.output<typeof printJobSchema>;
type Finish = { job: typeof printJobs.$inferSelect; outcome?: "ok" | "parcial" | "falha"; failureReason: string | null;
  /** ajuste de bandeja já lançada: mesmo número, auditoria com o antes e o depois */
  adjust?: { reason: string; before: Record<string, unknown> } };

/** Lança a bandeja (nova, ou a que estava "imprimindo"): baixa filamento, dá entrada nas boas com o custo real. */
async function postPrintTx(tx: Tx, ctx: TenantCtx, actor: Actor, d: ParsedPrint, fin?: Finish) {
  {
    const [printer] = await tx.select().from(printers).where(eq(printers.id, d.printerId));
    if (!printer || printer.archivedAt) throw new DomainError("validation", "Impressora não encontrada.", { printerId: "Escolha a impressora." });
    const test = d.purpose === "teste";
    const [it] = d.itemId ? await tx.select().from(items).where(eq(items.id, d.itemId)) : [];
    if (!test && (!it || !it.stockTracked || it.archivedAt)) throw new DomainError("validation", "Escolha uma peça com estoque.", { itemId: "Item inválido." });
    const params = await paramsTx(tx, ctx.orgId);
    // cada filamento: trava, lê o médio antes de tirar (o médio não muda na saída) e custeia as suas gramas
    const used = [];
    for (const f of d.filaments) {
      const fil = await assertFilament(tx, f.itemId);
      await tx.execute(sql`select 1 from erp.items where id = ${fil.id} for update`);
      const { cost } = await currentCost(tx, fil.id);
      used.push({ fil, grams: f.grams, unitCost: cost, cost: valueOfMilli(f.grams, cost) });
    }
    used.sort((a, b) => Number(b.grams) - Number(a.grams));
    const totalGrams = milliToString(used.reduce((a, u) => a + parseMilli(u.grams), 0n));
    const filamentCost = used.reduce((a, u) => a + u.cost, 0n);
    const fil = used[0].fil;
    const gramCost = microToString(unitCostOf(filamentCost, parseMilli(totalGrams)));   // médio ponderado por grama
    const hourly = hourlyCost(printer, params.energyKwhPrice).total;
    const m = trayCost({ grams: "0", filamentUnitCost: 0n, hours: d.hours, hourly, good: d.good });
    const total = filamentCost + m.machine;
    const c = { filament: filamentCost, machine: m.machine, total, unit: d.good > 0 ? unitCostOf(total, BigInt(d.good) * 1000n) : null };
    const outcome = fin?.outcome ?? (d.good === 0 ? "falha" : d.good < d.planned ? "parcial" : "ok");
    const vals = {
      purpose: d.purpose, testLabel: test ? d.testLabel : null, printerId: printer.id, itemId: it?.id ?? null,
      filamentItemId: fil.id, unitId: d.unitId, printedOn: d.printedOn,
      hours: d.hours, grams: totalGrams, planned: d.planned, good: d.good, hourlyCost: microToString(hourly), filamentUnitCost: gramCost,
      filamentCost: toDecimalString(c.filament), machineCost: toDecimalString(c.machine), totalCost: toDecimalString(c.total),
      unitCost: test || c.unit === null ? null : microToString(c.unit), notes: d.notes,
      productionOrderId: test ? null : d.productionOrderId, outcome, failureReason: fin?.failureReason ?? null,
    };
    const number = fin ? fin.job.number : await nextNumber(tx, ctx.orgId, "impressao");
    const [job] = fin
      ? await tx.update(printJobs).set({ ...vals, status: "lancado", finishedAt: fin.adjust ? fin.job.finishedAt : new Date() }).where(eq(printJobs.id, fin.job.id)).returning()
      : await tx.insert(printJobs).values({ orgId: ctx.orgId, number, createdBy: ctx.userId, finishedAt: new Date(), ...vals }).returning();
    if (!test && d.productionOrderId) {
      const [op] = await tx.select().from(productionOrders).where(eq(productionOrders.id, d.productionOrderId));
      if (!op || op.status === "cancelada" || op.itemId !== it.id) throw new DomainError("validation", "Esta bandeja não é da peça da OP (ou a OP foi cancelada).", { itemId: "Peça diferente da OP." });
      await syncOpStatusTx(tx, op.id);
    }
    const label = test ? `Teste #${number} (${d.testLabel}: ${d.good} ok de ${d.planned})`.slice(0, 300)
      : `Impressão #${number} (${it.sku}: ${d.good} boas de ${d.planned})`;
    for (const u of used) {
      await tx.insert(printJobFilaments).values({ orgId: ctx.orgId, jobId: job.id, filamentItemId: u.fil.id, grams: u.grams,
        unitCost: u.unitCost, cost: toDecimalString(u.cost) });
      await moveOut(tx, ctx, u.fil.id, d.unitId, u.grams, u.fil.unit, label, "impressao", job.id, u.unitCost);
    }
    if (!test && d.good > 0) await moveIn(tx, ctx, it.id, d.unitId, String(d.good), it.unit, microToString(c.unit!), label, "impressao", job.id);
    if (fin?.adjust) {
      const after = await jobSummaryTx(tx, job, used.map((u) => ({ name: u.fil.name, grams: u.grams })));
      const changes: Record<string, { antes: unknown; depois: unknown }> = {};
      for (const k of Object.keys(after)) {
        if (JSON.stringify(after[k]) !== JSON.stringify(fin.adjust.before[k])) changes[k] = { antes: fin.adjust.before[k] ?? null, depois: after[k] };
      }
      await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "print_job.adjusted", entityType: "print_job", entityId: job.id,
        data: { number, item: it?.sku ?? d.testLabel, motivo: fin.adjust.reason, mudancas: changes }, ip: actor.ip });
    } else {
      await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: fin ? "print_job.finished" : "print_job.recorded", entityType: "print_job", entityId: job.id,
        data: { number, purpose: d.purpose, item: it?.sku ?? d.testLabel, good: d.good, planned: d.planned, total: job.totalCost, outcome,
          reason: fin?.failureReason ?? null, filaments: used.map((u) => ({ sku: u.fil.sku, grams: u.grams })) }, ip: actor.ip });
    }
    return job;
  }
}

// ---------------------------------------------------------------- bandeja em dois momentos: iniciar e finalizar

export const FAILURE_REASONS = ["Descolou da mesa", "Bico entupiu", "Filamento acabou ou quebrou", "Deslocou camada", "Faltou energia",
  "Erro da máquina", "Defeito de acabamento", "Outro"] as const;

export const startSchema = z.object({
  purpose: z.enum(["producao", "teste"]).default("producao"),
  printerId: z.uuid("Escolha a impressora."),
  itemId: z.union([z.literal(""), z.uuid()]).optional().transform((v) => v || null),
  testLabel: z.string().trim().max(160).optional().transform((v) => v || null),
  unitId: z.uuid("Escolha a unidade."),
  planned: z.coerce.number().int("Peças inteiras.").min(1, "Quantas peças vão na bandeja?").max(500),
  plannedHours: qtyStr("Tempo previsto"),
  filaments: z.array(z.object({ itemId: z.uuid("Escolha o filamento."), grams: qtyStr("Gramas") })).min(1, "Informe o filamento previsto.").max(16),
  productionOrderId: z.string().optional().transform((v) => v || null).pipe(z.uuid().nullable()),
  notes: z.string().trim().max(300).optional().transform((v) => v || null),
}).refine((d) => d.purpose === "teste" || d.itemId, { path: ["itemId"], message: "Escolha a peça." })
  .refine((d) => d.purpose === "producao" || (d.testLabel && d.testLabel.length >= 2), { path: ["testLabel"], message: "Diga o que vai ser testado." });

/** Coloca a bandeja na máquina: nada sai do estoque ainda; fica "imprimindo" até finalizar. Uma por impressora. */
export async function startPrint(actor: Actor, input: z.input<typeof startSchema>) {
  const d = parseOrThrow(startSchema, input);
  return runAs(actor, "production.execute", async (tx, ctx) => {
    const [printer] = await tx.select().from(printers).where(eq(printers.id, d.printerId)).for("update");
    if (!printer || printer.archivedAt) throw new DomainError("validation", "Impressora não encontrada.", { printerId: "Escolha a impressora." });
    const [busy] = await tx.select({ number: printJobs.number }).from(printJobs).where(and(eq(printJobs.printerId, printer.id), eq(printJobs.status, "imprimindo")));
    if (busy) throw new DomainError("invalid_state", `${printer.name} já está imprimindo a bandeja #${busy.number}: finalize antes.`, { printerId: "Máquina ocupada." });
    const test = d.purpose === "teste";
    const [it] = d.itemId ? await tx.select().from(items).where(eq(items.id, d.itemId)) : [];
    if (!test && (!it || !it.stockTracked || it.archivedAt)) throw new DomainError("validation", "Escolha uma peça com estoque.", { itemId: "Item inválido." });
    for (const f of d.filaments) await assertFilament(tx, f.itemId);
    if (!test && !d.productionOrderId) d.productionOrderId = await ensureOpTx(tx, ctx, actor.ip ?? null, { itemId: it.id, printerId: printer.id, pieces: d.planned });
    if (!test && d.productionOrderId) {
      const [op] = await tx.select().from(productionOrders).where(eq(productionOrders.id, d.productionOrderId));
      if (!op || op.status === "cancelada" || op.status === "concluida" || op.itemId !== it.id)
        throw new DomainError("validation", "Esta OP não está aberta para esta peça.", { itemId: "Peça diferente da OP." });
    }
    const grams = milliToString(d.filaments.reduce((a, f) => a + parseMilli(f.grams), 0n));
    const number = await nextNumber(tx, ctx.orgId, "impressao");
    const now = new Date();
    const [job] = await tx.insert(printJobs).values({
      orgId: ctx.orgId, number, status: "imprimindo", purpose: d.purpose, testLabel: test ? d.testLabel : null, printerId: printer.id,
      itemId: it?.id ?? null, filamentItemId: d.filaments[0].itemId, unitId: d.unitId, printedOn: todayIn(ctx.timezone),
      hours: d.plannedHours, grams, planned: d.planned, good: 0, hourlyCost: "0", filamentUnitCost: "0", filamentCost: "0", machineCost: "0", totalCost: "0",
      notes: d.notes, createdBy: ctx.userId, productionOrderId: test ? null : d.productionOrderId,
      startedAt: now, plannedHours: d.plannedHours, plannedGrams: grams, plan: { filaments: d.filaments },
    }).returning();
    if (!test && d.productionOrderId) await syncOpStatusTx(tx, d.productionOrderId);
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "print_job.started", entityType: "print_job", entityId: job.id,
      data: { number, printer: printer.name, item: it?.sku ?? d.testLabel, planned: d.planned, hours: d.plannedHours, grams }, ip: actor.ip });
    return job;
  });
}

export const finishSchema = z.object({
  id: z.uuid(),
  outcome: z.enum(["ok", "parcial", "falha"], "Diga como terminou."),
  good: z.coerce.number().int("Peças inteiras.").min(0),
  hours: qtyStr("Horas"),
  filaments: z.array(z.object({ itemId: z.uuid("Escolha o filamento."), grams: qtyStr("Gramas") })).min(1, "Informe o filamento gasto.").max(16),
  failureReason: z.string().trim().max(60).optional().transform((v) => v || null),
  finishedOn: dateStr,
  notes: z.string().trim().max(300).optional().transform((v) => v || null),
});

/** Tira a bandeja da máquina com o que aconteceu de verdade. */
export async function finishPrint(actor: Actor, input: z.input<typeof finishSchema>) {
  const f = parseOrThrow(finishSchema, input);
  return runAs(actor, "production.execute", async (tx, ctx) => {
    const [job] = await tx.select().from(printJobs).where(eq(printJobs.id, f.id)).for("update");
    if (!job) throw new DomainError("not_found", "Bandeja não encontrada.");
    if (job.status !== "imprimindo") throw new DomainError("invalid_state", "Esta bandeja já foi finalizada.");
    const good = f.outcome === "falha" ? 0 : f.good;
    if (f.outcome === "ok" && good !== job.planned) throw new DomainError("validation", `Deu certo = as ${job.planned} peças boas. Se alguma falhou, escolha "Parte falhou".`, { good: "Confira as boas." });
    if (f.outcome === "parcial" && (good <= 0 || good >= job.planned)) throw new DomainError("validation", `Parte falhou: boas entre 1 e ${job.planned - 1}.`, { good: "Boas inválidas." });
    if (f.outcome !== "ok" && !f.failureReason) throw new DomainError("validation", "Escolha o motivo da falha.", { failureReason: "Escolha o motivo." });
    const d = parseOrThrow(printJobSchema, {
      purpose: job.purpose as "producao", printerId: job.printerId, itemId: job.itemId ?? "", testLabel: job.testLabel ?? undefined, unitId: job.unitId,
      printedOn: f.finishedOn, hours: f.hours, planned: job.planned, good, filaments: f.filaments,
      notes: [job.notes, f.notes].filter(Boolean).join(" · ").slice(0, 300) || undefined, productionOrderId: job.productionOrderId ?? undefined,
    });
    return postPrintTx(tx, ctx, actor, d, { job, outcome: f.outcome, failureReason: f.outcome === "ok" ? null : f.failureReason });
  });
}

/** Bandejas na máquina agora, com a previsão de término. */
export async function runningPrints(actor: Actor) {
  return runAs(actor, "production.read", async (tx) => {
    const rows = await tx.select({ j: printJobs, sku: items.sku, name: items.name, printer: printers.name, opNumber: productionOrders.number })
      .from(printJobs).leftJoin(items, eq(items.id, printJobs.itemId)).innerJoin(printers, eq(printers.id, printJobs.printerId))
      .leftJoin(productionOrders, eq(productionOrders.id, printJobs.productionOrderId))
      .where(eq(printJobs.status, "imprimindo")).orderBy(asc(printJobs.startedAt));
    const now = Date.now();
    return rows.map((r) => {
      const total = Number(r.j.plannedHours ?? r.j.hours);
      const elapsedH = r.j.startedAt ? Math.max(0, (now - r.j.startedAt.getTime()) / 3_600_000) : 0;
      const endsAt = r.j.startedAt ? new Date(r.j.startedAt.getTime() + total * 3_600_000) : null;
      return { ...r, endsAt, elapsedH, pct: total ? Math.min(100, (elapsedH / total) * 100) : 0, late: !!endsAt && endsAt.getTime() < now };
    });
  });
}

export async function cancelPrint(actor: Actor, id: string, reason: string) {
  const r = parseOrThrow(z.string().trim().min(3, "Explique o motivo.").max(300), reason);
  return runAs(actor, "production.plan", async (tx, ctx) => {
    const [j] = await tx.select().from(printJobs).where(eq(printJobs.id, id)).for("update");
    if (!j) throw new DomainError("not_found", "Apontamento não encontrado.");
    if (j.status === "imprimindo") {   // nem chegou a imprimir (ou foi lançada por engano): não mexe no estoque
      const [saved] = await tx.update(printJobs).set({ status: "cancelado", canceledAt: new Date(), canceledBy: ctx.userId, cancelReason: r }).where(eq(printJobs.id, j.id)).returning();
      if (j.productionOrderId) await syncOpStatusTx(tx, j.productionOrderId);
      await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "print_job.canceled", entityType: "print_job", entityId: j.id, data: { reason: r, running: true }, ip: actor.ip });
      return saved;
    }
    if (j.status !== "lancado") throw new DomainError("invalid_state", "Apontamento já cancelado.");
    const label = `Cancelamento da impressão #${j.number}: ${r}`.slice(0, 300);
    await returnFilamentTx(tx, ctx, j, label);
    await removePiecesTx(tx, ctx, j, label, "cancelar");
    const [saved] = await tx.update(printJobs).set({ status: "cancelado", canceledAt: new Date(), canceledBy: ctx.userId, cancelReason: r })
      .where(eq(printJobs.id, j.id)).returning();
    if (j.productionOrderId) await syncOpStatusTx(tx, j.productionOrderId);   // a OP volta a "em produção" se faltar bandeja
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "print_job.canceled", entityType: "print_job", entityId: j.id, data: { reason: r }, ip: actor.ip });
    return saved;
  });
}

/** Devolve ao estoque o filamento que a bandeja gastou. */
async function returnFilamentTx(tx: Tx, ctx: TenantCtx, j: typeof printJobs.$inferSelect, label: string) {
  const parts = await tx.select().from(printJobFilaments).where(eq(printJobFilaments.jobId, j.id));
  for (const p of parts.length ? parts : [{ filamentItemId: j.filamentItemId, grams: j.grams, unitCost: j.filamentUnitCost }]) {
    const [f] = await tx.select().from(items).where(eq(items.id, p.filamentItemId));
    await moveIn(tx, ctx, f.id, j.unitId, p.grams, f.unit, p.unitCost, label, "impressao", j.id);
  }
}

/** Tira do estoque as peças boas que a bandeja tinha dado entrada. */
async function removePiecesTx(tx: Tx, ctx: TenantCtx, j: typeof printJobs.$inferSelect, label: string, verb: string) {
  const [it] = j.itemId ? await tx.select().from(items).where(eq(items.id, j.itemId)) : [];
  if (j.purpose !== "producao" || j.good <= 0 || !it) return;
  await costOut(tx, it.id, String(j.good), j.unitCost!);
  try { await moveOut(tx, ctx, it.id, j.unitId, String(j.good), it.unit, label, "impressao", j.id, j.unitCost!); }
  catch (e) { if (e instanceof DomainError) throw new DomainError("invalid_state", `Não dá para ${verb}: as peças de ${it.sku} já foram usadas (${e.message})`); throw e; }
}

/** Retrato legível da bandeja para a auditoria (antes × depois do ajuste). */
async function jobSummaryTx(tx: Tx, j: typeof printJobs.$inferSelect, fils?: { name: string; grams: string }[]) {
  const [pr] = await tx.select({ name: printers.name }).from(printers).where(eq(printers.id, j.printerId));
  const [un] = await tx.select({ name: units.name }).from(units).where(eq(units.id, j.unitId));
  let list = fils;
  if (!list) {
    const parts = await tx.select({ name: items.name, grams: printJobFilaments.grams }).from(printJobFilaments)
      .innerJoin(items, eq(items.id, printJobFilaments.filamentItemId)).where(eq(printJobFilaments.jobId, j.id));
    list = parts.length ? parts : [{ name: (await tx.select({ name: items.name }).from(items).where(eq(items.id, j.filamentItemId)))[0]?.name ?? "?", grams: j.grams }];
  }
  const g = (v: string) => Number(v);
  return {
    maquina: pr?.name ?? "?", unidade: un?.name ?? "?", data: j.printedOn, pecas: j.planned, boas: j.good, horas: g(j.hours),
    filamento: [...list].sort((a, b) => a.name.localeCompare(b.name)).map((f) => `${f.name}: ${g(f.grams)} g`),
    motivo_da_falha: j.failureReason ?? null, custo: j.totalCost, observacao: j.notes ?? null,
  } as Record<string, unknown>;
}

export const adjustSchema = z.object({
  id: z.uuid(),
  reason: z.string().trim().min(3, "Diga por que está ajustando (fica no registro).").max(200),
  failureReason: z.string().trim().max(60).optional().transform((v) => v || null),
});

/**
 * Ajusta uma bandeja já lançada (máquina, data, peças, boas, horas, filamentos, observação) sem cancelar:
 * devolve o que ela tinha movimentado, lança de novo com os números certos (mesmo número) e grava na auditoria
 * quem ajustou, o motivo e o antes → depois de cada campo.
 */
export async function adjustPrint(actor: Actor, input: z.input<typeof adjustSchema> & Omit<z.input<typeof printJobSchema>, "purpose" | "itemId" | "testLabel" | "productionOrderId">) {
  const a = parseOrThrow(adjustSchema, input);
  return runAs(actor, "production.plan", async (tx, ctx) => {
    const [j] = await tx.select().from(printJobs).where(eq(printJobs.id, a.id)).for("update");
    if (!j) throw new DomainError("not_found", "Bandeja não encontrada.");
    if (j.status !== "lancado") throw new DomainError("invalid_state", j.status === "imprimindo" ? "Esta bandeja ainda está imprimindo: use Finalizar." : "Bandeja cancelada não pode ser ajustada.");
    const d = parseOrThrow(printJobSchema, { ...input, purpose: j.purpose, itemId: j.itemId ?? "", testLabel: j.testLabel ?? undefined,
      productionOrderId: j.productionOrderId ?? "" });
    if (d.good > d.planned) throw new DomainError("validation", "Boas não pode passar das peças na bandeja.", { good: "Mais boas que peças." });
    if (d.good < d.planned && j.purpose === "producao" && !a.failureReason) throw new DomainError("validation", "Diga o motivo das peças perdidas.", { failureReason: "Escolha o motivo." });
    const before = await jobSummaryTx(tx, j);
    const label = `Ajuste da impressão #${j.number}: ${a.reason}`.slice(0, 300);
    // ordem pensada para não travar no estoque: devolve o filamento, lança o certo e só então tira as peças antigas
    await returnFilamentTx(tx, ctx, j, label);
    await tx.delete(printJobFilaments).where(eq(printJobFilaments.jobId, j.id));
    const job = await postPrintTx(tx, ctx, actor, d, { job: j, failureReason: d.good < d.planned ? a.failureReason : null, adjust: { reason: a.reason, before } });
    await removePiecesTx(tx, ctx, j, label, "ajustar");
    return job;
  });
}

// ---------------------------------------------------------------- apontamento de embalagem

export const packJobSchema = z.object({
  outputItemId: z.uuid("Escolha o que foi embalado."),
  unitId: z.uuid("Escolha a unidade."),
  packedOn: dateStr,
  qty: z.coerce.number().int("Quantidade inteira.").min(1, "Quantos pacotes."),
  minutes: z.union([z.string(), z.number()]).optional().transform((v) => (v === undefined || v === "" ? null : String(v).replace(",", ".")))
    .refine((v) => v === null || (Number(v) >= 0 && Number(v) < 100000), "Minutos inválidos."),
  picks: z.array(z.object({ itemId: z.uuid(), qty: z.coerce.number().int().min(0) })).default([]),
  notes: z.string().trim().max(300).optional().transform((v) => v || null),
});

export async function recordPack(actor: Actor, input: z.input<typeof packJobSchema>) {
  const d = parseOrThrow(packJobSchema, input);
  const picks = d.picks.filter((p) => p.qty > 0);
  const picked = picks.reduce((a, p) => a + p.qty, 0);
  if (picks.length && picked !== d.qty) {
    throw new DomainError("validation", `As figuras escolhidas somam ${picked}, mas foram ${d.qty} pacotes: cada pacote leva uma.`, { qty: "Confira as figuras." });
  }
  return runAs(actor, "production.execute", async (tx, ctx) => {
    const [out] = await tx.select().from(items).where(eq(items.id, d.outputItemId));
    if (!out || !out.stockTracked || out.archivedAt) throw new DomainError("validation", "Escolha o pacote (item com estoque).", { outputItemId: "Item inválido." });
    const comps = await tx.select().from(itemComponents).where(eq(itemComponents.parentId, out.id));
    if (!comps.length && !picks.length) throw new DomainError("invalid_state", `${out.sku} não tem composição: defina no catálogo o que vai dentro (ex.: sachê e ficha).`);
    // consumo total por item (milésimos); figuras somam por cima da composição
    const need = new Map<string, bigint>();
    for (const c of comps) need.set(c.componentId, (need.get(c.componentId) ?? 0n) + parseMilli(c.qty) * BigInt(d.qty));
    for (const p of picks) need.set(p.itemId, (need.get(p.itemId) ?? 0n) + BigInt(p.qty) * 1000n);
    const ids = [...need.keys()].sort();
    const params = await paramsTx(tx, ctx.orgId);
    await tx.select({ id: items.id }).from(items).where(inArray(items.id, ids)).orderBy(asc(items.id)).for("update");
    const lines: { itemId: string; sku: string; unit: string; qty: string; cost: string; total: Cents }[] = [];
    for (const id of ids) {
      const c = await currentCost(tx, id);
      const milli = need.get(id)!;
      lines.push({ itemId: id, sku: c.sku, unit: c.unit, qty: toScaledString(milli, 3), cost: c.cost, total: valueOf(milli, parseMicro(c.cost)) });
    }
    const materials = lines.reduce((a, l) => a + l.total, 0n);
    const labor = d.minutes === null ? 0n : divRoundHalfEven(parseMilli(d.minutes) * parseMoney(params.laborHourCost), 60_000n);
    const total = materials + labor;
    const unit = unitCostOf(total, BigInt(d.qty) * 1000n);
    const number = await nextNumber(tx, ctx.orgId, "embalagem");
    const [job] = await tx.insert(packJobs).values({
      orgId: ctx.orgId, number, outputItemId: out.id, unitId: d.unitId, packedOn: d.packedOn, qty: d.qty, minutes: d.minutes,
      laborCost: toDecimalString(labor), materialsCost: toDecimalString(materials), totalCost: toDecimalString(total), unitCost: microToString(unit),
      notes: d.notes, createdBy: ctx.userId,
    }).returning();
    await tx.insert(packJobInputs).values(lines.map((l) => ({ orgId: ctx.orgId, packJobId: job.id, itemId: l.itemId, qty: l.qty, unitCost: l.cost, total: toDecimalString(l.total) })));
    const label = `Embalagem #${number} (${d.qty} ${out.sku})`;
    for (const l of lines) {
      try { await moveOut(tx, ctx, l.itemId, d.unitId, l.qty, l.unit, label, "embalagem", job.id, l.cost); }
      catch (e) { if (e instanceof DomainError) throw new DomainError("invalid_state", `Falta ${l.sku} para embalar: ${e.message}`); throw e; }
    }
    await moveIn(tx, ctx, out.id, d.unitId, String(d.qty), out.unit, microToString(unit), label, "embalagem", job.id);
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "pack_job.recorded", entityType: "pack_job", entityId: job.id,
      data: { number, item: out.sku, qty: d.qty, total: job.totalCost }, ip: actor.ip });
    return job;
  });
}

export async function cancelPack(actor: Actor, id: string, reason: string) {
  const r = parseOrThrow(z.string().trim().min(3, "Explique o motivo.").max(300), reason);
  return runAs(actor, "production.plan", async (tx, ctx) => {
    const [j] = await tx.select().from(packJobs).where(eq(packJobs.id, id)).for("update");
    if (!j) throw new DomainError("not_found", "Apontamento não encontrado.");
    if (j.status !== "lancado") throw new DomainError("invalid_state", "Apontamento já cancelado.");
    const [out] = await tx.select().from(items).where(eq(items.id, j.outputItemId));
    const label = `Cancelamento da embalagem #${j.number}: ${r}`.slice(0, 300);
    await costOut(tx, out.id, String(j.qty), j.unitCost);
    try { await moveOut(tx, ctx, out.id, j.unitId, String(j.qty), out.unit, label, "embalagem", j.id, j.unitCost); }
    catch (e) { if (e instanceof DomainError) throw new DomainError("invalid_state", `Não dá para cancelar: os pacotes já foram usados (${e.message})`); throw e; }
    const ins = await tx.select({ x: packJobInputs, unit: items.unit }).from(packJobInputs).innerJoin(items, eq(items.id, packJobInputs.itemId))
      .where(eq(packJobInputs.packJobId, j.id)).orderBy(asc(packJobInputs.itemId));
    for (const { x, unit } of ins) await moveIn(tx, ctx, x.itemId, j.unitId, x.qty, unit, x.unitCost, label, "embalagem", j.id);
    const [saved] = await tx.update(packJobs).set({ status: "cancelado", canceledAt: new Date(), canceledBy: ctx.userId, cancelReason: r })
      .where(eq(packJobs.id, j.id)).returning();
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "pack_job.canceled", entityType: "pack_job", entityId: j.id, data: { reason: r }, ip: actor.ip });
    return saved;
  });
}

// ---------------------------------------------------------------- perdas depois da impressora (acabamento e embalagem)

/** O que costuma estragar a figura depois da impressora: ao tirar suporte, limpar, lixar. */
export const FINISHING_REASONS = ["Quebrou ao tirar o suporte", "Queimou no acabamento", "Lixou ou cortou errado", "Caiu e quebrou", "Outro"] as const;
/** O que estraga na embalagem: sachê na seladora, ficha, pacote pronto. */
export const PACKING_REASONS = ["Queimou na seladora", "Rasgou ou furou", "Amassou ou sujou", "Selou errado", "Outro"] as const;
export type LossStage = "acabamento" | "embalagem";

export const lossSchema = z.object({
  stage: z.enum(["acabamento", "embalagem"]),
  itemId: z.uuid("Escolha o que estragou."),
  unitId: z.uuid("Escolha a unidade."),
  qty: z.coerce.number({ error: "Quantas se perderam." }).int("Quantidade inteira.").min(1, "Quantas se perderam.").max(10000, "Quantidade alta demais."),
  reason: z.string({ error: "Escolha o que aconteceu." }).trim().min(1, "Escolha o que aconteceu."),
  notes: z.string().trim().max(200, "Observação: no máximo 200 letras.").optional().transform((v) => v || null),
}).refine((d) => (d.stage === "acabamento" ? FINISHING_REASONS : PACKING_REASONS).includes(d.reason as never), { message: "Escolha o que aconteceu.", path: ["reason"] });

/**
 * Baixa do que estragou depois da impressora: figura no acabamento; sachê, ficha ou pacote pronto na embalagem.
 * Sai do estoque pelo custo médio, com motivo, e fica marcado como perda da etapa (não mexe na bandeja nem na embalagem lançada).
 */
export async function recordLoss(actor: Actor, input: z.input<typeof lossSchema>) {
  const d = parseOrThrow(lossSchema, input);
  return runAs(actor, "production.execute", async (tx, ctx) => {
    const [it] = await tx.select().from(items).where(eq(items.id, d.itemId)).for("update");
    if (!it || !it.stockTracked || it.archivedAt) throw new DomainError("validation", "Escolha um item com estoque.", { itemId: "Item inválido." });
    const [rel] = await tx.execute(sql`select
        exists(select 1 from erp.item_components c where c.parent_id = ${it.id}) as is_pack,
        exists(select 1 from erp.item_components c where c.component_id = ${it.id}) as in_pack`) as unknown as [{ is_pack: boolean; in_pack: boolean }];
    const ok = d.stage === "acabamento" ? it.kind === "produto" && !rel.is_pack : rel.is_pack || (rel.in_pack && it.kind !== "produto");
    if (!ok) throw new DomainError("validation", d.stage === "acabamento" ? "No acabamento, escolha uma figura." : "Na embalagem, escolha o pacote ou um material dele (sachê, ficha).", { itemId: "Item inválido." });
    const stageName = d.stage === "acabamento" ? "acabamento" : "embalagem";
    const reason = `Perda na ${stageName === "acabamento" ? "limpeza/acabamento" : "embalagem"}: ${d.reason}${d.notes ? ` (${d.notes})` : ""}`.slice(0, 300);
    let bal;
    try { bal = await applyBalance(tx, ctx.orgId, it.id, d.unitId, { onHand: `-${d.qty}` }, it.unit); }
    catch (e) { if (e instanceof DomainError) throw new DomainError("invalid_state", `Não há ${d.qty} ${it.name} nessa unidade: ${e.message}`); throw e; }
    const mv = await insertMovement(tx, ctx, { itemId: it.id, unitId: d.unitId, kind: "saida", qty: `-${d.qty}`, balanceAfter: bal.on_hand, reason, refType: d.stage === "acabamento" ? "acabamento" : "perda_embalagem" });
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: d.stage === "acabamento" ? "finishing_loss.recorded" : "packing_loss.recorded",
      entityType: "stock_movement", entityId: String(mv.id), data: { item: it.sku, qty: d.qty, reason: d.reason, notes: d.notes, value: mv.totalValue }, ip: actor.ip });
    return { ...mv, name: it.name };
  });
}

// ---------------------------------------------------------------- consultas

export async function productionOverview(actor: Actor) {
  return runAs(actor, "production.read", async (tx, ctx) => {
    const today = todayIn(ctx.timezone);
    const monthStart = `${today.slice(0, 8)}01`;
    const prints = await tx.select({ j: printJobs, sku: items.sku, name: items.name, printer: printers.name, opNumber: productionOrders.number })
      .from(printJobs).leftJoin(items, eq(items.id, printJobs.itemId)).innerJoin(printers, eq(printers.id, printJobs.printerId))
      .leftJoin(productionOrders, eq(productionOrders.id, printJobs.productionOrderId))
      .where(sql`${printJobs.status} <> 'imprimindo'`).orderBy(desc(printJobs.number)).limit(30);
    const packs = await tx.select({ j: packJobs, sku: items.sku, name: items.name })
      .from(packJobs).innerJoin(items, eq(items.id, packJobs.outputItemId)).orderBy(desc(packJobs.number)).limit(20);
    const [m] = await tx.execute(sql`
      select coalesce(sum(planned) filter (where status = 'lancado' and purpose = 'producao' and printed_on >= ${monthStart}::date), 0)::int as planned,
             coalesce(sum(good) filter (where status = 'lancado' and purpose = 'producao' and printed_on >= ${monthStart}::date), 0)::int as good,
             coalesce(sum(hours) filter (where status = 'lancado' and printed_on >= ${monthStart}::date), 0)::text as hours,
             coalesce(sum(grams) filter (where status = 'lancado' and printed_on >= ${monthStart}::date), 0)::text as grams,
             coalesce(sum(total_cost) filter (where status = 'lancado' and purpose = 'producao' and printed_on >= ${monthStart}::date), 0)::text as cost,
             coalesce(sum(total_cost) filter (where status = 'lancado' and purpose = 'teste' and printed_on >= ${monthStart}::date), 0)::text as test_cost,
             count(*) filter (where status = 'lancado' and purpose = 'teste' and printed_on >= ${monthStart}::date)::int as tests,
             (select coalesce(sum(qty), 0)::int from erp.pack_jobs where status = 'lancado' and packed_on >= ${monthStart}::date) as packed,
             (select coalesce(-sum(sm.qty), 0)::int from erp.stock_movements sm where sm.ref_type = 'acabamento' and sm.at >= ${monthStart}::date) as finishing_lost,
             (select coalesce(-sum(sm.total_value), 0)::text from erp.stock_movements sm where sm.ref_type = 'acabamento' and sm.at >= ${monthStart}::date) as finishing_lost_value,
             (select coalesce(-sum(sm.total_value), 0)::text from erp.stock_movements sm where sm.ref_type = 'perda_embalagem' and sm.at >= ${monthStart}::date) as packing_lost_value
      from erp.print_jobs`) as unknown as [{ planned: number; good: number; hours: string; grams: string; cost: string; test_cost: string; tests: number; packed: number; finishing_lost: number; finishing_lost_value: string; packing_lost_value: string }];
    const ids = prints.map((p) => p.j.id);
    const parts = ids.length ? await tx.select({ jobId: printJobFilaments.jobId, itemId: printJobFilaments.filamentItemId, grams: printJobFilaments.grams, name: items.name })
      .from(printJobFilaments).innerJoin(items, eq(items.id, printJobFilaments.filamentItemId)).where(inArray(printJobFilaments.jobId, ids)) : [];
    const withFil = prints.map((p) => ({ ...p, filaments: parts.filter((x) => x.jobId === p.j.id) }));
    return { today, monthStart, month: m, prints: withFil, packs };
  });
}

/** Opções dos formulários: peças impressas (com ficha), filamentos, pacotes com composição e as figuras em estoque. */
export async function productionFormOptions(actor: Actor) {
  return runAs(actor, "production.read", async (tx) => {
    const all = await tx.select({ id: items.id, sku: items.sku, name: items.name, unit: items.unit, kind: items.kind, avg: items.avgCost,
      onHand: sql<string>`coalesce((select sum(b.on_hand) from erp.stock_balances b where b.item_id = items.id), 0)::text`,
      comps: sql<number>`(select count(*)::int from erp.item_components c where c.parent_id = items.id)` })
      .from(items).where(and(eq(items.stockTracked, true), isNull(items.archivedAt))).orderBy(asc(items.sku));
    const base = await tx.select().from(printProfiles);
    const fils = await profileFilamentsTx(tx);
    const profiles = base.map((p) => ({ ...p, colors: fils.filter((f) => f.profileId === p.id).map((f) => ({ filamentItemId: f.filamentItemId, grams: f.grams, color: f.color, altFilamentItemId: f.altFilamentItemId })) }));
    const prs = await tx.select({ id: printers.id, name: printers.name, unitId: printers.unitId }).from(printers).where(isNull(printers.archivedAt)).orderBy(asc(printers.name));
    const us = await tx.select({ id: units.id, name: units.name }).from(units).where(and(isNull(units.archivedAt), sql`${units.kind} <> 'consignacao'`)).orderBy(asc(units.name));
    const packParts = new Set((await tx.select({ id: itemComponents.componentId }).from(itemComponents)).map((r) => r.id));
    // onde está cada item (para a baixa de perda sair da unidade certa)
    const where = await tx.execute(sql`select b.item_id as "itemId", b.unit_id as "unitId", b.on_hand::text as "onHand"
      from erp.stock_balances b where b.on_hand > 0 order by b.on_hand desc`) as unknown as { itemId: string; unitId: string; onHand: string }[];
    return {
      stockByUnit: [...where],
      printable: all.filter((i) => i.kind === "produto" && i.comps === 0), filaments: all.filter((i) => i.unit === "g"),
      packMaterials: all.filter((i) => i.kind !== "produto" && i.unit !== "g" && packParts.has(i.id)),
      packs: all.filter((i) => i.comps > 0), figures: all.filter((i) => i.kind === "produto" && i.comps === 0),
      profiles, printers: prs, units: us,
    };
  });
}
