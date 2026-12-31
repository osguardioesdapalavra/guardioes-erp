/**
 * Comercial: vendedores, metas e comissão.
 *
 * - Vendedor: interno ou externo (funcionário). Embaixador é outro modelo (Embaixadores da Palavra).
 *   O pedido guarda o vendedor; sem informar, herda o vendedor responsável pelo cliente (carteira).
 * - Meta: o QUE mede × ONDE (empresa, vendedor, canal, cliente, segmento) × valor mensal.
 *   Mudar o valor vale a partir do mês atual; os meses passados guardam a meta que tinham.
 * - Comissão: % do vendedor sobre as vendas confirmadas do mês (sem frete), pedido a pedido. Faixas opcionais pelo tamanho
 *   do pedido (a partir de N pacotes → %) premiam o pedido grande. Fecha no dia 1 e vai para o Financeiro.
 */
import { and, asc, desc, eq, inArray, isNull, lte, or, gte, sql } from "drizzle-orm";
import { z } from "zod";
import type { Tx } from "@/server/db/client";
import { customers, finEntries, goals, items, orgMembers, sellerCommissions, sellers } from "@/server/db/schema";
import { addDays, todayIn } from "@/server/lib/dates";
import { DomainError } from "@/server/lib/errors";
import { parseMoney, toDecimalString } from "@/server/lib/money";
import { audit } from "@/server/modules/audit/audit";
import { runAs, type Actor, type TenantCtx } from "@/server/modules/access/context";
import { parseOrThrow } from "@/server/modules/identity/identity";
import { pace } from "@/server/modules/insights/dashboard";
import { channelKey, groupBy, inScope, loadOutflow, loadSales, measure, METRICS, monthEnd, prevMonth, SCOPES, TIPOS, type Metric, type SaleRow, type Scope } from "./metrics";

export const COMMISSION_CATEGORY_SELLERS = "Comissões de vendedores";
const dup = (e: unknown) => { const x = e as { code?: string; cause?: { code?: string } }; return x?.code === "23505" || x?.cause?.code === "23505"; };
const opt = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);
const pctSchema = z.union([z.string(), z.number()]).transform((v, c) => {
  const n = Number(String(v ?? "").trim().replace("%", "").replace(",", ".") || "0");
  if (!Number.isFinite(n) || n < 0 || n > 50) { c.addIssue({ code: "custom", message: "Comissão entre 0% e 50%." }); return z.NEVER; }
  return n.toFixed(2);
});

// ---------------------------------------------------------------- vendedores

export type CommissionTier = { fromPacks: number; pct: string };
type CommissionRule = { commissionPct: string; commissionTiers: CommissionTier[] | null };

/** % de um pedido: a maior faixa alcançada pelos pacotes do pedido; sem faixa, o % padrão do vendedor. */
export function orderPct(s: CommissionRule, packs: number): string {
  const hit = [...(s.commissionTiers ?? [])].sort((a, b) => b.fromPacks - a.fromPacks).find((t) => packs >= t.fromPacks);
  return hit ? hit.pct : s.commissionPct;
}

/** Comissão de um conjunto de pedidos, pedido a pedido. `pct` é o % efetivo (comissão ÷ vendas). */
export function commissionOf(s: CommissionRule, rows: Pick<SaleRow, "net" | "packs">[]) {
  let base = 0n, amount = 0n;
  for (const r of rows) {
    base += r.net;
    amount += (r.net * BigInt(Math.round(Number(orderPct(s, r.packs)) * 100))) / 10000n;
  }
  const pct = base > 0n ? (Number((amount * 1000000n) / base) / 10000).toFixed(2) : s.commissionPct;
  return { base, amount, pct };
}

export const hasCommission = (s: CommissionRule) => Number(s.commissionPct) > 0 || (s.commissionTiers ?? []).some((t) => Number(t.pct) > 0);

export const sellerSchema = z.object({
  name: z.string().trim().min(2, "Informe o nome.").max(120),
  kind: z.enum(["interno", "externo"]).default("interno"),
  email: z.string().trim().toLowerCase().nullish().transform((v) => v || null).refine((v) => v === null || z.email().safeParse(v).success, "E-mail inválido."),
  phone: z.string().nullish().transform((v) => (v ?? "").replace(/\D/g, "") || null).refine((v) => v === null || /^\d{10,13}$/.test(v), "Telefone com DDD."),
  doc: z.string().nullish().transform((v) => (v ?? "").replace(/[^0-9A-Za-z]/g, "").toUpperCase() || null)
    .refine((v) => v === null || /^(\d{11}|[0-9A-Z]{14})$/.test(v), "CPF ou CNPJ inválido."),
  region: opt(80),
  commissionPct: pctSchema.default("0"),
  commissionTiers: z.array(z.object({
    fromPacks: z.coerce.number().int("Pacotes inteiros.").min(2, "A faixa começa em 2 pacotes ou mais.").max(100000),
    pct: pctSchema,
  })).max(5, "No máximo 5 faixas.").default([])
    .transform((ts) => [...new Map(ts.map((t) => [t.fromPacks, t])).values()].sort((a, b) => a.fromPacks - b.fromPacks)),
  pixKey: opt(120),
  notes: opt(1000),
  active: z.boolean().default(true),
  // login do ERP ligado ao vendedor: sem "crm.team", o CRM dele mostra só a própria carteira. Ausente = não muda.
  userId: z.union([z.literal(""), z.uuid("Escolha um usuário da equipe.")]).optional().transform((v) => (v === undefined ? undefined : v || null)),
});

export async function saveSeller(actor: Actor, id: string | null, input: z.input<typeof sellerSchema>) {
  const d = parseOrThrow(sellerSchema, input);
  return runAs(actor, "sales.manage", async (tx, ctx) => {
    if (d.userId) {
      const [m] = await tx.select({ id: orgMembers.userId }).from(orgMembers)
        .where(and(eq(orgMembers.orgId, ctx.orgId), eq(orgMembers.userId, d.userId), eq(orgMembers.status, "active")));
      if (!m) throw new DomainError("validation", "Esse usuário não está ativo na equipe.", { userId: "Usuário inválido." });
      const [other] = await tx.select({ name: sellers.name }).from(sellers)
        .where(and(eq(sellers.userId, d.userId), id ? sql`${sellers.id} <> ${id}::uuid` : sql`true`));
      if (other) throw new DomainError("conflict", `Esse login já está ligado ao vendedor ${other.name}.`, { userId: "Já ligado a outro vendedor." });
    }
    let row;
    try {
      row = id ? (await tx.transaction((sp) => sp.update(sellers).set(d).where(eq(sellers.id, id)).returning()))[0]
        : (await tx.transaction((sp) => sp.insert(sellers).values({ ...d, orgId: ctx.orgId }).returning()))[0];
    } catch (e) { if (dup(e)) throw new DomainError("conflict", "Já existe vendedor com esse nome.", { name: "Já cadastrado." }); throw e; }
    if (!row) throw new DomainError("not_found", "Vendedor não encontrado.");
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: id ? "seller.updated" : "seller.created", entityType: "seller", entityId: row.id,
      data: { name: d.name, kind: d.kind, commissionPct: d.commissionPct, commissionTiers: d.commissionTiers, active: d.active, userId: d.userId }, ip: actor.ip });
    return row;
  });
}

export async function listSellers(actor: Actor, opts: { all?: boolean } = {}) {
  return runAs(actor, "sales.read", async (tx) => tx.select({
    s: sellers,
    customers: sql<number>`(select count(*)::int from erp.customers c where c.seller_id = sellers.id and c.archived_at is null)`,
  }).from(sellers).where(opts.all ? undefined : eq(sellers.active, true)).orderBy(desc(sellers.active), asc(sellers.name)));
}

/** Logins da equipe que podem ser ligados a um vendedor (nome, e-mail e papel). */
export async function sellerLoginOptions(actor: Actor) {
  return runAs(actor, "sales.read", (tx, ctx) => tx.select({ userId: orgMembers.userId, name: orgMembers.name, email: orgMembers.email, role: orgMembers.roleName })
    .from(orgMembers).where(and(eq(orgMembers.orgId, ctx.orgId), eq(orgMembers.status, "active"))).orderBy(asc(orgMembers.name)));
}

/** Liga clientes à carteira de um vendedor (ou tira, com sellerId null). */
export async function assignCustomers(actor: Actor, sellerId: string | null, customerIds: string[]) {
  return runAs(actor, "sales.manage", async (tx, ctx) => {
    if (!customerIds.length) return 0;
    const r = await tx.update(customers).set({ sellerId }).where(inArray(customers.id, customerIds)).returning({ id: customers.id });
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "seller.customers", entityType: "seller", entityId: sellerId ?? ctx.orgId,
      data: { customers: customerIds.length }, ip: actor.ip });
    return r.length;
  });
}

// ---------------------------------------------------------------- metas

const monthRe = /^\d{4}-\d{2}$/;
export const goalSchema = z.object({
  metric: z.enum(Object.keys(METRICS) as [Metric, ...Metric[]]),
  scope: z.enum(Object.keys(SCOPES) as [Scope, ...Scope[]]).default("empresa"),
  scopeRef: z.string().trim().max(80).nullish().transform((v) => v || null),
  target: z.union([z.string(), z.number()]).transform((v, c) => {
    const n = Number(String(v).trim().replace(/^R\$\s*/, "").replace(/\./g, (m, i, s) => (String(s).includes(",") ? "" : m)).replace(",", "."));
    if (!Number.isFinite(n) || n <= 0) { c.addIssue({ code: "custom", message: "Informe a meta (maior que zero)." }); return z.NEVER; }
    return n.toFixed(2);
  }),
  fromMonth: z.string().regex(monthRe, "Mês inválido."),
  toMonth: z.string().nullish().transform((v) => v || null).refine((v) => v === null || monthRe.test(v), "Mês inválido."),
  onDashboard: z.boolean().default(false),
  notes: opt(300),
}).superRefine((d, c) => {
  if (d.scope !== "empresa" && !d.scopeRef) c.addIssue({ code: "custom", path: ["scopeRef"], message: `Escolha ${SCOPES[d.scope].toLowerCase()}.` });
  if (d.toMonth && d.toMonth < d.fromMonth) c.addIssue({ code: "custom", path: ["toMonth"], message: "O fim vem depois do início." });
  if (d.onDashboard && d.scope !== "empresa") c.addIssue({ code: "custom", path: ["onDashboard"], message: "No painel vai só meta da empresa toda." });
  if (["clientes_ativos", "clientes_novos", "carteira_ativa"].includes(d.metric) && d.scope === "cliente") c.addIssue({ code: "custom", path: ["metric"], message: "Meta de clientes não faz sentido para um cliente só." });
  if (d.metric === "carteira_ativa" && (d.scope === "canal" || (d.scope === "tipo" && d.scopeRef !== "lojista"))) c.addIssue({ code: "custom", path: ["metric"], message: "Carteira ativa conta lojistas: use empresa, vendedor, segmento ou tipo Lojistas." });
  if (d.scope === "tipo" && d.scopeRef && !(d.scopeRef in TIPOS)) c.addIssue({ code: "custom", path: ["scopeRef"], message: "Escolha Lojistas ou Consumidor final." });
}).transform((d) => ({ ...d, scopeRef: d.scope === "empresa" ? null : d.scopeRef }));

const firstOf = (m: string) => `${m}-01`;

/**
 * Cria ou altera. Alterar uma meta que já valia em meses passados encerra a antiga no mês anterior e cria a nova
 * a partir do mês atual: o histórico não muda.
 */
export async function saveGoal(actor: Actor, id: string | null, input: z.input<typeof goalSchema>) {
  const d = parseOrThrow(goalSchema, input);
  return runAs(actor, "sales.manage", async (tx, ctx) => {
    const thisMonth = todayIn(ctx.timezone).slice(0, 7);
    const values = { metric: d.metric, scope: d.scope, scopeRef: d.scopeRef, target: d.target, fromMonth: firstOf(d.fromMonth),
      toMonth: d.toMonth ? firstOf(d.toMonth) : null, onDashboard: d.onDashboard, notes: d.notes };
    if (d.onDashboard) await tx.update(goals).set({ onDashboard: false }).where(eq(goals.onDashboard, true));
    let row;
    if (id) {
      const [old] = await tx.select().from(goals).where(eq(goals.id, id)).for("update");
      if (!old) throw new DomainError("not_found", "Meta não encontrada.");
      const startedBefore = old.fromMonth < firstOf(thisMonth);
      const valueChanged = old.target !== d.target || old.metric !== d.metric || old.scope !== d.scope || old.scopeRef !== d.scopeRef;
      if (startedBefore && valueChanged) {
        await tx.update(goals).set({ toMonth: firstOf(prevMonth(thisMonth)), onDashboard: false }).where(eq(goals.id, id));
        [row] = await tx.insert(goals).values({ ...values, fromMonth: firstOf(d.fromMonth > thisMonth ? d.fromMonth : thisMonth), orgId: ctx.orgId, createdBy: ctx.userId }).returning();
      } else {
        [row] = await tx.update(goals).set(values).where(eq(goals.id, id)).returning();
      }
    } else {
      [row] = await tx.insert(goals).values({ ...values, orgId: ctx.orgId, createdBy: ctx.userId }).returning();
    }
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: id ? "goal.updated" : "goal.created", entityType: "goal", entityId: row.id,
      data: { ...values, antes: id }, ip: actor.ip });
    return row;
  });
}

/** Encerra (a partir do mês anterior) ou apaga, se ainda não começou a valer. */
export async function endGoal(actor: Actor, id: string) {
  return runAs(actor, "sales.manage", async (tx, ctx) => {
    const [g] = await tx.select().from(goals).where(eq(goals.id, id)).for("update");
    if (!g) throw new DomainError("not_found", "Meta não encontrada.");
    const thisMonth = firstOf(todayIn(ctx.timezone).slice(0, 7));
    if (g.fromMonth >= thisMonth) await tx.delete(goals).where(eq(goals.id, id));
    else await tx.update(goals).set({ toMonth: firstOf(prevMonth(thisMonth.slice(0, 7))), onDashboard: false }).where(eq(goals.id, id));
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "goal.ended", entityType: "goal", entityId: id, data: { metric: g.metric, scope: g.scope }, ip: actor.ip });
  });
}

async function goalsOfMonth(tx: Tx, month: string) {
  const m = firstOf(month);
  return tx.select().from(goals).where(and(lte(goals.fromMonth, m), or(isNull(goals.toMonth), gte(goals.toMonth, m))))
    .orderBy(desc(goals.onDashboard), sql`case ${goals.scope} when 'empresa' then 0 when 'canal' then 1 when 'vendedor' then 2 when 'segmento' then 3 else 4 end`, asc(goals.metric));
}

export type GoalProgress = ReturnType<typeof progressOf>;
function progressOf(g: typeof goals.$inferSelect, rows: SaleRow[], month: string, today: string, label: string, rows60: SaleRow[] = rows) {
  const money = METRICS[g.metric].money;
  const target = money ? Math.round(Number(g.target) * 100) : Number(g.target);
  // carteira ativa olha os últimos 60 dias, não só o mês
  const mine = (g.metric === "carteira_ativa" ? rows60 : rows).filter((r) => inScope(r, g.scope, g.scopeRef));
  const done = measure(mine, g.metric, firstOf(month));
  // ticket médio e carteira não acumulam no mês: compara direto com o alvo
  const p = g.metric === "ticket_medio" || g.metric === "carteira_ativa" ? null : pace({ target, done, start: firstOf(month), end: monthEnd(month), today });
  return { goal: g, label, money, target, done, pct: target ? Math.round((done / target) * 100) : 0, pace: p };
}

// ---------------------------------------------------------------- visão do mês

/** Tudo do Comercial num mês: metas, totais, por vendedor, canal, cliente e segmento. */
export async function commercialMonth(actor: Actor, month?: string) {
  return runAs(actor, "sales.read", async (tx, ctx) => monthTx(tx, ctx, month));
}

export async function monthTx(tx: Tx, ctx: TenantCtx, month?: string) {
  const today = todayIn(ctx.timezone);
  const m = month && monthRe.test(month) ? month : today.slice(0, 7);
  const from = firstOf(m), to = monthEnd(m);
  const pm = prevMonth(m);
  // mês anterior até o mesmo dia (comparação justa no meio do mês)
  const sameDay = m === today.slice(0, 7) ? Number(today.slice(8, 10)) : 31;
  const prevTo = [monthEnd(pm), `${pm}-${String(sameDay).padStart(2, "0")}`].sort()[0];
  const winEnd = m === today.slice(0, 7) ? today : to;
  const [rows, prevRows, gs, sl, cs, rows60] = await Promise.all([
    loadSales(tx, ctx.timezone, from, to), loadSales(tx, ctx.timezone, firstOf(pm), prevTo), goalsOfMonth(tx, m),
    tx.select().from(sellers).orderBy(asc(sellers.name)),
    tx.select({ id: customers.id, name: customers.name, tradeName: customers.tradeName, segment: customers.segment, defaultModality: customers.defaultModality,
      sellerId: customers.sellerId, city: customers.city, uf: customers.uf }).from(customers).where(isNull(customers.archivedAt)),
    loadSales(tx, ctx.timezone, addDays(winEnd, -59), winEnd),
  ]);
  const itemIds = [...new Set(rows.flatMap((r) => r.lines.map((l) => l.itemId)))];
  const itemNames = itemIds.length ? new Map((await tx.select({ id: items.id, name: items.name }).from(items).where(inArray(items.id, itemIds))).map((i) => [i.id, i.name])) : new Map<string, string>();
  const sellerName = new Map(sl.map((s) => [s.id, s.name]));
  const custName = new Map(cs.map((c) => [c.id, c.tradeName || c.name]));
  const labelOf = (g: typeof goals.$inferSelect) => {
    const what = METRICS[g.metric].label;
    switch (g.scope) {
      case "empresa": return what;
      case "vendedor": return `${what} · ${sellerName.get(g.scopeRef!) ?? "vendedor"}`;
      case "cliente": return `${what} · ${custName.get(g.scopeRef!) ?? "cliente"}`;
      case "canal": return `${what} · ${g.scopeRef === "site_embaixador" ? "Site · Embaixador" : g.scopeRef}`;
      case "segmento": return `${what} · ${g.scopeRef}`;
      case "tipo": return `${what} · ${TIPOS[g.scopeRef as keyof typeof TIPOS] ?? g.scopeRef}`;
    }
  };
  const goalsP = gs.map((g) => progressOf(g, rows, m, today, labelOf(g), rows60));
  const total = (rs: SaleRow[]) => ({
    pacotes: measure(rs, "pacotes"), faturamento: BigInt(measure(rs, "faturamento")), pedidos: rs.length,
    ticket: BigInt(measure(rs, "ticket_medio")), clientes: measure(rs, "clientes_ativos"), novos: measure(rs, "clientes_novos", from),
  });
  const bySeller = groupBy(rows, (r) => r.sellerId ?? "", from).map((g) => {
    const s = sl.find((x) => x.id === g.key);
    return { ...g, seller: s ?? null, name: s?.name ?? "Sem vendedor (lojas online e atendimento da empresa)",
      commission: s ? commissionOf(s, g.rows).amount : 0n,
      goal: goalsP.find((p) => p.goal.scope === "vendedor" && p.goal.scopeRef === g.key) ?? null };
  });
  // vendedores sem venda no mês também aparecem (com meta, se tiverem)
  for (const s of sl.filter((x) => x.active && !bySeller.some((b) => b.key === x.id))) {
    bySeller.push({ key: s.id, rows: [], pacotes: 0, faturamento: 0n, pedidos: 0, clientes: 0, novos: 0, seller: s, name: s.name, commission: 0n,
      goal: goalsP.find((p) => p.goal.scope === "vendedor" && p.goal.scopeRef === s.id) ?? null });
  }
  const byChannel = groupBy(rows, (r) => channelKey(r), from);
  const outflow = await loadOutflow(tx, ctx.timezone, from, to, rows);
  const byCustomer = groupBy(rows, (r) => r.customerId ?? r.customerName, from).map((g) => ({ ...g, name: custName.get(g.key) ?? g.rows[0].customerName,
    customer: cs.find((c) => c.id === g.key) ?? null }));
  // sem segmento no cadastro: quem compra no site e no marketplace é consumidor final; lojista sem segmento aparece à parte para completar o cadastro
  const bySegment = groupBy(rows, (r) => r.segment ?? (r.reseller ? "Lojista sem segmento" : "Consumidor final (site e marketplaces)"), from);
  // pontos de venda (revenda e consignado): quem comprou no mês × quem não comprou
  const points = cs.filter((c) => c.defaultModality !== "venda");
  const bought = new Set(rows.map((r) => r.customerId));
  return {
    month: m, today, isCurrent: m === today.slice(0, 7), goals: goalsP, totals: total(rows), prev: total(prevRows), prevMonth: pm,
    bySeller, byChannel, outflow, byCustomer: byCustomer.slice(0, 15), bySegment,
    points: { total: points.length, active: points.filter((p) => bought.has(p.id)).length,
      idle: points.filter((p) => !bought.has(p.id)).map((p) => ({ id: p.id, name: p.tradeName || p.name, city: p.city, uf: p.uf })) },
    rows, itemNames,
    /** por dia e produto (para o ritmo semana a semana do Painel), em pacotes */
    itemDaily: rows.flatMap((r) => r.lines.map((l) => ({ d: r.day, name: itemNames.get(l.itemId) ?? "?", qty: l.qty }))),
  };
}

/** A meta que o Painel mostra: a marcada "no painel"; senão a de pacotes da empresa; senão nenhuma. */
export function dashboardGoal(goalsP: GoalProgress[]) {
  return goalsP.find((g) => g.goal.onDashboard) ?? goalsP.find((g) => g.goal.scope === "empresa" && g.goal.metric === "pacotes") ?? null;
}

export async function listGoals(actor: Actor) {
  return runAs(actor, "sales.read", async (tx) => tx.select().from(goals).orderBy(sql`${goals.toMonth} is null desc`, desc(goals.fromMonth), asc(goals.scope)));
}

// ---------------------------------------------------------------- comissão

/** Comissão prevista/fechada de um mês: % do vendedor × vendas confirmadas sem frete. */
export async function commissionsOfMonth(actor: Actor, month: string) {
  return runAs(actor, "sales.read", async (tx, ctx) => {
    const m = monthRe.test(month) ? month : todayIn(ctx.timezone).slice(0, 7);
    const [rows, sl, closed] = await Promise.all([
      loadSales(tx, ctx.timezone, firstOf(m), monthEnd(m)), tx.select().from(sellers).orderBy(asc(sellers.name)),
      tx.select({ c: sellerCommissions, due: finEntries.dueOn, paid: finEntries.status }).from(sellerCommissions)
        .leftJoin(finEntries, and(eq(finEntries.sellerCommissionId, sellerCommissions.id), sql`${finEntries.status} <> 'cancelado'`))
        .where(and(eq(sellerCommissions.refMonth, firstOf(m)), eq(sellerCommissions.status, "fechada"))),
    ]);
    return sl.filter((s) => hasCommission(s) || closed.some((c) => c.c.sellerId === s.id)).map((s) => {
      const mine = rows.filter((r) => r.sellerId === s.id);
      const { base, amount, pct } = commissionOf(s, mine);
      const c = closed.find((x) => x.c.sellerId === s.id) ?? null;
      // pedidos que bateram uma faixa (para mostrar "3 pedidos na faixa de 105+")
      const tiered = mine.filter((r) => orderPct(s, r.packs) !== s.commissionPct).length;
      return { seller: s, orders: mine.length, base, pct, amount, tiered,
        closed: c ? { ...c.c, due: c.due, status: c.paid } : null };
    });
  });
}

/** Fecha a comissão do mês (padrão: mês anterior). Idempotente: vendedor já fechado no mês fica como está. */
export async function closeSellerCommissions(actor: Actor, month?: string) {
  return runAs(actor, "finance.manage", async (tx, ctx) => {
    const today = todayIn(ctx.timezone);
    const m = month ?? prevMonth(today.slice(0, 7));
    if (m >= today.slice(0, 7)) throw new DomainError("invalid_state", "Só dá para fechar um mês que já acabou.");
    const [y, mo] = m.split("-").map(Number);
    const due = new Date(Date.UTC(y, mo, 10)).toISOString().slice(0, 10);   // dia 10 do mês seguinte
    const rows = await loadSales(tx, ctx.timezone, firstOf(m), monthEnd(m));
    const sl = (await tx.select().from(sellers)).filter(hasCommission);
    const done: { seller: string; amount: string }[] = [];
    for (const s of sl) {
      const mine = rows.filter((r) => r.sellerId === s.id);
      const { base, amount, pct } = commissionOf(s, mine);
      if (amount <= 0n) continue;
      const [exists] = await tx.select({ id: sellerCommissions.id }).from(sellerCommissions)
        .where(and(eq(sellerCommissions.sellerId, s.id), eq(sellerCommissions.refMonth, firstOf(m)), eq(sellerCommissions.status, "fechada")));
      if (exists) continue;
      const [c] = await tx.insert(sellerCommissions).values({ orgId: ctx.orgId, sellerId: s.id, refMonth: firstOf(m), orders: mine.length,
        base: toDecimalString(base), pct, amount: toDecimalString(amount), createdBy: ctx.userId }).returning();
      await tx.insert(finEntries).values({ orgId: ctx.orgId, direction: "pagar", category: COMMISSION_CATEGORY_SELLERS,
        description: `Comissão ${s.name} · ${m.slice(5, 7)}/${m.slice(0, 4)} (${mine.length} pedido(s), ${pct.replace(".", ",")}%${(s.commissionTiers ?? []).length ? " com faixas" : ""})`.slice(0, 200),
        counterparty: s.name.slice(0, 160), amount: toDecimalString(amount), dueOn: due, sellerCommissionId: c.id,
        notes: s.pixKey ? `Pix: ${s.pixKey}` : null, createdBy: ctx.userId });
      await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "seller.commission.closed", entityType: "seller", entityId: s.id,
        data: { month: m, base: toDecimalString(base), pct, tiers: s.commissionTiers, amount: toDecimalString(amount) }, ip: actor.ip });
      done.push({ seller: s.name, amount: toDecimalString(amount) });
    }
    return { month: m, closed: done };
  });
}

export { parseMoney };
