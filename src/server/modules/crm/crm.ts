/**
 * CRM dos Guardiões (31/12/2026): a venda na rua e o relacionamento com o lojista, dentro do ERP (um banco só).
 *
 * O ERP é dono do que é fato (cliente, pedido, preço, estoque, nota, boleto). Aqui só entra o que acontece antes e entre
 * os pedidos: etapa do prospect, visitas (com a contagem de pacotinhos que sobraram no balcão) e tarefas (próxima ação).
 *
 * Regras:
 *   - Ritmo de cada ponto = intervalo médio entre os pedidos dele (Carteira). "Atrasou o ritmo" é relativo ao próprio
 *     ponto (passou de 1,5× o intervalo, com folga mínima de 10 dias), e não um número fixo para todos.
 *   - Giro no balcão (sell-through) = entre duas contagens: o que tinha + o que chegou − o que sobrou, por semana.
 *     Com o giro, estima quando a caixa esvazia; sem contagem, usa a próxima compra prevista pelo ritmo.
 *   - "Hoje" junta, por prioridade: tarefas vencidas e do dia, reposição (esvazia ou recompra em até 3 dias),
 *     2º pedido pendente, quem atrasou o ritmo e prospects em andamento sem contato há 7 dias.
 * Nada é enviado sozinho: o WhatsApp abre com a mensagem pronta para a pessoa revisar.
 *
 * Carteira: quem não tem "crm.team" (o vendedor) só enxerga e mexe nos clientes ligados ao cadastro de vendedor dele.
 * A trava vale aqui no servidor, em toda leitura e escrita, e não só no menu.
 */
import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { crmTasks, crmVisits, customers, items, sellers, units } from "@/server/db/schema";
import { addDays, todayIn } from "@/server/lib/dates";
import { DomainError } from "@/server/lib/errors";
import { parseMoney, type Cents } from "@/server/lib/money";
import { audit } from "@/server/modules/audit/audit";
import { can, runAs, type Actor, type TenantCtx } from "@/server/modules/access/context";
import type { Tx } from "@/server/db/client";
import { assess, carteiraMessage } from "@/server/modules/commercial/carteira";
import { loadSales } from "@/server/modules/commercial/metrics";
import { saveAttachmentTx, type UploadedFile } from "@/server/modules/files/attachments";
import { firstName, normalizePhone, waLink } from "@/server/modules/sales/whatsapp";
import { parseOrThrow } from "@/server/modules/identity/identity";
import { createOrderTx, packsOf, previewPriceTx, validateOrder } from "@/server/modules/sales/orders";
import { monthTx } from "@/server/modules/commercial/commercial";
import { isValidCnpj, isValidCpf } from "@/server/lib/documentos";
import { toDecimalString } from "@/server/lib/money";

export const STAGES = {
  lista: "Na lista", contato: "Em contato", amostra: "Amostra / visita", negociando: "Negociando", perdido: "Perdido",
} as const;
export type Stage = keyof typeof STAGES;
export const RESULTS = {
  pediu: "Pediu", vai_pedir: "Vai pedir", relacionamento: "Só relacionamento", ausente: "Não encontrei", sem_interesse: "Sem interesse",
} as const;
export type Result = keyof typeof RESULTS;
export const CHANNELS = { visita: "Visita", whatsapp: "WhatsApp", ligacao: "Ligação" } as const;

const days = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);

/**
 * Giro no balcão a partir das duas últimas contagens e das entregas no meio. Puro.
 * Devolve pacotes por semana e a data em que a caixa deve esvaziar (ou null sem dado suficiente).
 */
export function giro(counts: { day: string; left: number }[], deliveries: { day: string; packs: number }[], today: string) {
  const cs = [...counts].sort((a, b) => a.day.localeCompare(b.day));
  const cur = cs.at(-1) ?? null;
  const prev = cs.length > 1 ? cs.at(-2)! : null;
  if (!cur) return { perWeek: null, emptyOn: null, lastCount: null, onShelf: null };
  const after = deliveries.filter((d) => d.day > cur.day).reduce((a, d) => a + d.packs, 0);
  if (!prev || days(prev.day, cur.day) < 1) return { perWeek: null, emptyOn: null, lastCount: cur, onShelf: cur.left + after };
  const between = deliveries.filter((d) => d.day > prev.day && d.day <= cur.day).reduce((a, d) => a + d.packs, 0);
  const sold = prev.left + between - cur.left;
  const span = days(prev.day, cur.day);
  if (sold < 0) return { perWeek: null, emptyOn: null, lastCount: cur, onShelf: cur.left + after };
  const perDay = sold / span;
  const perWeek = Math.round(perDay * 7 * 10) / 10;
  const onShelf = Math.max(0, Math.round(cur.left + after - perDay * Math.max(0, days(cur.day, today))));
  const emptyOn = perDay > 0 ? addDays(today, Math.floor(onShelf / perDay)) : null;
  return { perWeek, emptyOn, lastCount: cur, onShelf };
}

/** Atrasou em relação ao próprio ritmo (precisa de 2 pedidos para ter ritmo). */
export const lateOnRhythm = (a: { orders: number; since: number | null; gap: number }) =>
  a.orders >= 2 && a.since !== null && a.since > Math.max(Math.round(a.gap * 1.5), a.gap + 10);

const MSG = {
  segundo: `Oi, {nome}! Aqui é o Daniel, dos Guardiões da Palavra 😊
Como os Guardiões estão saindo aí na {loja}? Se a caixa estiver baixando, já separo a reposição para você.`,
  prospect: `Oi, {nome}! Aqui é o Daniel, dos Guardiões da Palavra 😊
Somos uma marca de mini personagens bíblicos colecionáveis feitos no Brasil, em pacotinhos surpresa com caixa expositora de balcão. Posso passar aí para mostrar? Levo uma amostra, sem compromisso.`,
  tarefa: `Oi, {nome}! Aqui é o Daniel, dos Guardiões da Palavra 😊
Passando para dar sequência ao que combinamos.`,
};
const fill = (body: string, contact: string | null, store: string) => body.replace("{nome}", firstName(contact) || "tudo bem").replace("{loja}", store);

export type Reason = "tarefa" | "repor" | "segundo" | "atrasado" | "prospect";
export const REASONS: Record<Reason, { label: string; badge: string }> = {
  tarefa: { label: "Combinado", badge: "info" },
  repor: { label: "Repor", badge: "warn" },
  segundo: { label: "2º pedido", badge: "warn" },
  atrasado: { label: "Atrasou o ritmo", badge: "danger" },
  prospect: { label: "Prospect", badge: "info" },
};

type Point = {
  id: string; name: string; legalName: string; contactName: string | null; whatsapp: string | null; phone: string | null; segment: string | null;
  street: string | null; number: string | null; district: string | null; city: string | null; uf: string | null; sellerId: string | null;
  reseller: boolean; crmStage: Stage | null;
};
const pointCols = {
  id: customers.id, name: customers.tradeName, legalName: customers.name, contactName: customers.contactName, whatsapp: customers.whatsapp,
  phone: customers.phone, segment: customers.segment, street: customers.street, number: customers.number, district: customers.district,
  city: customers.city, uf: customers.uf, sellerId: customers.sellerId, reseller: customers.reseller, crmStage: customers.crmStage,
};
const addressOf = (p: Point) => [p.street && `${p.street}${p.number ? `, ${p.number}` : ""}`, p.district, p.city && `${p.city}${p.uf ? ` - ${p.uf}` : ""}`].filter(Boolean).join(", ") || null;

/** De quem é a carteira que este usuário enxerga: toda (null) ou a do vendedor ligado ao usuário. */
export type Scope = { restricted: boolean; sellerId: string | null };
export async function scopeOf(tx: Tx, ctx: TenantCtx): Promise<Scope> {
  if (can(ctx, "crm.team")) return { restricted: false, sellerId: null };
  const [s] = await tx.select({ id: sellers.id }).from(sellers).where(and(eq(sellers.userId, ctx.userId), eq(sellers.active, true))).limit(1);
  return { restricted: true, sellerId: s?.id ?? null };
}
/** Filtro de clientes pela carteira (undefined = sem filtro). Vendedor sem cadastro ligado não vê ninguém. */
const inScope = (sc: Scope) => (!sc.restricted ? undefined : sc.sellerId ? eq(customers.sellerId, sc.sellerId) : sql`false`);
async function assertInScope(tx: Tx, sc: Scope, customerId: string) {
  if (!sc.restricted) return;
  const [c] = await tx.select({ id: customers.id }).from(customers).where(and(eq(customers.id, customerId), inScope(sc)));
  if (!c) throw new DomainError("not_found", "Ponto de venda não encontrado na sua carteira.");
}

async function loadPoints(tx: Parameters<Parameters<typeof runAs>[2]>[0], ids: string[] | undefined, sc: Scope) {
  const rows = await tx.select(pointCols).from(customers).where(and(isNull(customers.archivedAt), inScope(sc),
    ids ? inArray(customers.id, ids) : or(eq(customers.reseller, true), sql`${customers.crmStage} is not null`)));
  return rows.map((r) => ({ ...r, name: r.name || r.legalName })) as Point[];
}

async function countsByCustomer(tx: Parameters<Parameters<typeof runAs>[2]>[0], tz: string, ids: string[]) {
  if (!ids.length) return new Map<string, { day: string; left: number }[]>();
  const rows = (await tx.execute(sql`
    select customer_id, (happened_at at time zone ${tz})::date::text as day, packs_left
      from erp.crm_visits where packs_left is not null and customer_id in (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)})
     order by happened_at`)) as unknown as { customer_id: string; day: string; packs_left: number }[];
  const m = new Map<string, { day: string; left: number }[]>();
  for (const r of rows) {
    const l = m.get(r.customer_id) ?? [];
    const same = l.findIndex((x) => x.day === r.day);
    if (same >= 0) l[same] = { day: r.day, left: r.packs_left }; else l.push({ day: r.day, left: r.packs_left });   // a última do dia vale
    m.set(r.customer_id, l);
  }
  return m;
}

async function lateReceivables(tx: Parameters<Parameters<typeof runAs>[2]>[0], today: string) {
  const rows = (await tx.execute(sql`
    select o.customer_id, sum(e.amount - e.fee)::text as v
      from erp.fin_entries e join erp.orders o on o.id = e.order_id
     where e.direction = 'receber' and e.status = 'aberto' and e.due_on < ${today}::date and o.customer_id is not null
     group by 1`)) as unknown as { customer_id: string; v: string }[];
  return new Map(rows.map((r) => [r.customer_id, parseMoney(r.v)]));
}

/** A tela "Hoje": o que fazer agora, por prioridade, e a rota agrupada por cidade. */
export async function crmToday(actor: Actor) {
  return runAs(actor, "crm.read", async (tx, ctx) => {
    const today = todayIn(ctx.timezone);
    const sc = await scopeOf(tx, ctx);
    const points = await loadPoints(tx, undefined, sc);
    const ids = points.map((p) => p.id);
    const [sales, counts, tasks, lastContact, late] = await Promise.all([
      loadSales(tx, ctx.timezone, addDays(today, -364), today),
      countsByCustomer(tx, ctx.timezone, ids),
      tx.select().from(crmTasks).where(and(eq(crmTasks.status, "aberta"), sql`${crmTasks.dueOn} <= ${addDays(today, 7)}::date`)).orderBy(crmTasks.dueOn),
      tx.execute(sql`select customer_id, max((happened_at at time zone ${ctx.timezone})::date)::text as day from erp.crm_visits group by 1`) as unknown as Promise<{ customer_id: string; day: string }[]>,
      lateReceivables(tx, today),
    ]);
    const lastOf = new Map(lastContact.map((r) => [r.customer_id, r.day]));
    const buys = new Map<string, { day: string; packs: number }[]>();
    for (const r of sales) if (r.customerId) buys.set(r.customerId, [...(buys.get(r.customerId) ?? []), { day: r.day, packs: r.packs }]);
    const taskPoints = tasks.filter((t) => !ids.includes(t.customerId)).map((t) => t.customerId);
    const extra = taskPoints.length ? await loadPoints(tx, [...new Set(taskPoints)], sc) : [];   // fora da carteira não volta
    const all = [...points, ...extra];
    type Item = { id: string; name: string; city: string | null; uf: string | null; segment: string | null; address: string | null; reason: Reason;
      detail: string; priority: number; wa: string | null; due?: string; taskId?: string; late: Cents; stage: Stage | null };
    const items: Item[] = [];
    const upcoming: (Item & { due: string })[] = [];
    for (const p of all) {
      const b = buys.get(p.id) ?? [];
      const a = assess(b, today, 0);
      const g = giro(counts.get(p.id) ?? [], b, today);
      const phone = normalizePhone(p.whatsapp) ?? normalizePhone(p.phone);
      const wa = (body: string) => (phone ? waLink(phone, fill(body, p.contactName, p.name)) : null);
      const base = { id: p.id, name: p.name, city: p.city, uf: p.uf, segment: p.segment, address: addressOf(p), late: late.get(p.id) ?? 0n, stage: p.crmStage };
      const contactedToday = lastOf.get(p.id) === today;
      for (const t of tasks.filter((x) => x.customerId === p.id)) {
        const it = { ...base, reason: "tarefa" as const, detail: t.title, priority: t.dueOn < today ? 0 : 1, wa: wa(MSG.tarefa), due: t.dueOn, taskId: t.id };
        if (t.dueOn <= today) items.push(it); else upcoming.push(it);
      }
      if (contactedToday) continue;
      if (a.orders > 0 && a.situation !== "perdido") {
        const soon = addDays(today, 3);
        const emptySoon = g.emptyOn !== null && g.emptyOn <= soon;
        if (emptySoon || (a.nextOn !== null && a.nextOn <= soon && !lateOnRhythm(a))) {
          items.push({ ...base, reason: "repor", priority: 2, wa: wa(carteiraMessage("recomprar", p.contactName, p.name)),
            detail: emptySoon ? `caixa deve esvaziar ${g.emptyOn! <= today ? "já" : `em ${days(today, g.emptyOn!)} dia(s)`} (giro ${g.perWeek}/semana)`
              : `recompra prevista ${a.nextOn! <= today ? `desde ${br(a.nextOn!)}` : `em ${br(a.nextOn!)}`} · compra a cada ~${a.gap} dias` });
          continue;
        }
      }
      if (a.orders === 1 && a.since !== null && a.since >= 14 && a.since <= 75) {
        items.push({ ...base, reason: "segundo", priority: 3, wa: wa(MSG.segundo), detail: `1º pedido há ${a.since} dias e ainda não recomprou` });
        continue;
      }
      if (lateOnRhythm(a) && a.since! <= 150) {
        items.push({ ...base, reason: "atrasado", priority: 4, wa: wa(carteiraMessage("risco", p.contactName, p.name)),
          detail: `${a.since} dias sem comprar · costuma comprar a cada ~${a.gap} dias` });
        continue;
      }
      if (a.orders === 0 && p.crmStage && ["contato", "amostra", "negociando"].includes(p.crmStage)) {
        const last = lastOf.get(p.id) ?? null;
        if (!last || days(last, today) >= 7)
          items.push({ ...base, reason: "prospect", priority: 5, wa: wa(MSG.prospect),
            detail: `${STAGES[p.crmStage]} · ${last ? `último contato há ${days(last, today)} dias` : "sem contato registrado"}` });
      }
    }
    items.sort((x, y) => x.priority - y.priority || (x.due ?? "").localeCompare(y.due ?? "") || x.name.localeCompare(y.name));
    upcoming.sort((x, y) => x.due.localeCompare(y.due));
    const count = (r: Reason) => items.filter((i) => i.reason === r).length;
    const [{ week }] = (await tx.execute(sql`select count(*)::int as week from erp.crm_visits
      where (happened_at at time zone ${ctx.timezone})::date > ${addDays(today, -7)}::date
        and (${!sc.restricted} or user_id = ${ctx.userId}::uuid)`)) as unknown as [{ week: number }];
    const prospects = points.filter((p) => p.crmStage && p.crmStage !== "perdido" && !(buys.get(p.id)?.length)).length;
    return { today, items, upcoming, restricted: sc.restricted, noSeller: sc.restricted && !sc.sellerId, summary: { tarefa: count("tarefa"), repor: count("repor"), segundo: count("segundo"), atrasado: count("atrasado"),
      prospect: count("prospect"), visitsWeek: week, prospects } };
  });
}
const br = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

/** Ficha do ponto: números do ERP + o que aconteceu no CRM, numa linha do tempo só. */
export async function crmPoint(actor: Actor, id: string) {
  return runAs(actor, "crm.read", async (tx, ctx) => {
    const today = todayIn(ctx.timezone);
    const sc = await scopeOf(tx, ctx);
    const [p] = await loadPoints(tx, [id], sc);
    if (!p) throw new DomainError("not_found", "Ponto de venda não encontrado.");
    const [sales, counts, visits, tasks, orders, open, seller] = await Promise.all([
      loadSales(tx, ctx.timezone, addDays(today, -729), today),
      countsByCustomer(tx, ctx.timezone, [id]),
      tx.select().from(crmVisits).where(eq(crmVisits.customerId, id)).orderBy(desc(crmVisits.happenedAt)).limit(100),
      tx.select().from(crmTasks).where(eq(crmTasks.customerId, id)).orderBy(desc(crmTasks.createdAt)).limit(100),
      tx.execute(sql`select o.id, o.number, (o.created_at at time zone ${ctx.timezone})::date::text as day, o.status::text as status,
          o.modality::text as modality, o.total::text as total from erp.orders o where o.customer_id = ${id}::uuid order by o.created_at desc limit 50`) as unknown as
        Promise<{ id: string; number: number; day: string; status: string; modality: string; total: string }[]>,
      tx.execute(sql`select coalesce(sum(e.amount - e.fee), 0)::text as v, coalesce(sum(case when e.due_on < ${today}::date then e.amount - e.fee end), 0)::text as late
          from erp.fin_entries e join erp.orders o on o.id = e.order_id
         where e.direction = 'receber' and e.status = 'aberto' and o.customer_id = ${id}::uuid`) as unknown as Promise<[{ v: string; late: string }]>,
      p.sellerId ? tx.select({ name: sellers.name }).from(sellers).where(eq(sellers.id, p.sellerId)) : Promise.resolve([]),
    ]);
    const b = sales.filter((s) => s.customerId === id).map((s) => ({ day: s.day, packs: s.packs }));
    const packsByOrder = new Map(sales.filter((s) => s.customerId === id).map((s) => [s.id, s.packs]));
    const a = assess(b, today, 0);
    const g = giro(counts.get(id) ?? [], b, today);
    const phone = normalizePhone(p.whatsapp) ?? normalizePhone(p.phone);
    const msg = a.orders === 0 ? fill(MSG.prospect, p.contactName, p.name)
      : a.orders === 1 ? fill(MSG.segundo, p.contactName, p.name) : carteiraMessage(lateOnRhythm(a) ? "risco" : a.situation, p.contactName, p.name);
    type Ev = { at: string; kind: "pedido" | "visita" | "tarefa"; title: string; detail?: string; href?: string; photoId?: string | null; status?: string; taskId?: string; due?: string };
    const ev: Ev[] = [
      ...orders.map((o) => ({ at: o.day, kind: "pedido" as const, title: `Pedido P${String(o.number).padStart(5, "0")}`, href: sc.restricted ? undefined : `/app/pedidos/${o.id}`,
        detail: `${packsByOrder.get(o.id) ?? "—"} pacotes · R$ ${Number(o.total).toLocaleString("pt-BR", { minimumFractionDigits: 2 })} · ${o.modality}`, status: o.status })),
      ...visits.map((v) => ({ at: v.happenedAt.toISOString(), kind: "visita" as const, title: `${CHANNELS[v.channel]} · ${RESULTS[v.result]}`,
        detail: [v.packsLeft !== null ? `${v.packsLeft} pacotinhos no balcão` : null, v.note].filter(Boolean).join(" · ") || undefined, photoId: v.photoId })),
      ...tasks.filter((t) => t.status !== "aberta").map((t) => ({ at: (t.doneAt ?? t.createdAt).toISOString(), kind: "tarefa" as const,
        title: `${t.status === "feita" ? "Feito" : "Cancelado"}: ${t.title}`, due: t.dueOn })),
    ].sort((x, y) => y.at.localeCompare(x.at));
    return {
      today, point: { ...p, address: addressOf(p), seller: seller[0]?.name ?? null, phone, wa: phone ? waLink(phone, msg) : null },
      a, g, lateRhythm: lateOnRhythm(a), receivable: { open: parseMoney(open[0].v), late: parseMoney(open[0].late) },
      openTasks: tasks.filter((t) => t.status === "aberta").sort((x, y) => x.dueOn.localeCompare(y.dueOn)),
      timeline: ev, isProspect: a.orders === 0, restricted: sc.restricted,
    };
  });
}

/** Prospecção: quem ainda não comprou, por etapa. */
export async function crmProspects(actor: Actor) {
  return runAs(actor, "crm.read", async (tx, ctx) => {
    const today = todayIn(ctx.timezone);
    const sc = await scopeOf(tx, ctx);
    const rows = await tx.select({ ...pointCols, createdAt: customers.createdAt, lostReason: customers.crmLostReason }).from(customers)
      .where(and(isNull(customers.archivedAt), inScope(sc), sql`${customers.crmStage} is not null`,
        sql`not exists (select 1 from erp.orders o where o.customer_id = ${customers.id} and o.status <> 'cancelado' and o.modality in ('venda','faturada'))`))
      .orderBy(customers.createdAt);
    const last = (await tx.execute(sql`select customer_id, max((happened_at at time zone ${ctx.timezone})::date)::text as day, count(*)::int as n
      from erp.crm_visits group by 1`)) as unknown as { customer_id: string; day: string; n: number }[];
    const lastOf = new Map(last.map((r) => [r.customer_id, r]));
    // cadastros do portal: decisão do escritório, não aparecem para o vendedor
    const [{ apps }] = sc.restricted ? [{ apps: 0 }] : (await tx.execute(sql`select count(*)::int as apps from erp.reseller_applications where status in ('novo', 'em_analise')`)) as unknown as [{ apps: number }];
    const list = rows.map((r) => {
      const name = r.name || r.legalName;
      const phone = normalizePhone(r.whatsapp) ?? normalizePhone(r.phone);
      const l = lastOf.get(r.id);
      return { ...r, name, phone, wa: phone ? waLink(phone, fill(MSG.prospect, r.contactName, name)) : null,
        lastDay: l?.day ?? null, contacts: l?.n ?? 0, idle: l ? days(l.day, today) : null };
    });
    const segs = (await tx.execute(sql`select name from erp.business_segments where active order by sort, name`)) as unknown as { name: string }[];
    return { today, list, apps, restricted: sc.restricted, segments: segs.length ? segs.map((x) => x.name) : FALLBACK_SEGMENTS };
  });
}

const FALLBACK_SEGMENTS = ["Loja de brinquedos", "Livraria / Livraria cristã", "Papelaria / Presentes", "Posto / Conveniência", "Igreja / Ministério",
  "Artigos religiosos", "Supermercado / Mercado", "Farmácia / Drogaria", "Escola / Cantina", "Outro"];

// ---------------------------------------------------------------- escrita

const opt = (n: number) => z.string().trim().max(n).optional().transform((v) => v || null);
const visitSchema = z.object({
  customerId: z.string().uuid("Escolha o ponto de venda."),
  channel: z.enum(["visita", "whatsapp", "ligacao"]).default("visita"),
  result: z.enum(["pediu", "vai_pedir", "sem_interesse", "ausente", "relacionamento"], { message: "Escolha o resultado." }),
  packsLeft: z.union([z.literal(""), z.coerce.number().int("Número inteiro.").min(0, "Não pode ser negativo.").max(9999)]).optional()
    .transform((v) => (v === "" || v === undefined ? null : v)),
  note: opt(2000),
  nextInDays: z.union([z.literal(""), z.coerce.number().int().min(0).max(365)]).optional().transform((v) => (v === "" || v === undefined ? null : v)),
  nextTitle: opt(200),
  closeOpen: z.boolean().default(true),
});

/** Registra uma visita/contato (em segundos): resultado, contagem no balcão, foto, nota e a próxima ação. */
export async function registerVisit(actor: Actor, input: z.input<typeof visitSchema>, photo?: UploadedFile | null) {
  const d = parseOrThrow(visitSchema, input);
  return runAs(actor, "crm.manage", async (tx, ctx) => {
    const sc = await scopeOf(tx, ctx);
    const [c] = await tx.select({ id: customers.id, sellerId: customers.sellerId, stage: customers.crmStage }).from(customers)
      .where(and(eq(customers.id, d.customerId), isNull(customers.archivedAt), inScope(sc)));
    if (!c) throw new DomainError("not_found", "Ponto de venda não encontrado.");
    const today = todayIn(ctx.timezone);
    const id = randomUUID();
    const photoId = photo ? await saveAttachmentTx(tx, ctx, { entityType: "crm_visit", entityId: id, kind: "foto", file: photo }) : null;
    await tx.insert(crmVisits).values({ id, orgId: ctx.orgId, customerId: c.id, userId: ctx.userId, sellerId: c.sellerId, channel: d.channel,
      result: d.result, packsLeft: d.packsLeft, note: d.note, photoId });
    if (d.closeOpen)
      await tx.update(crmTasks).set({ status: "feita", doneAt: new Date(), doneBy: ctx.userId })
        .where(and(eq(crmTasks.customerId, c.id), eq(crmTasks.status, "aberta"), sql`${crmTasks.dueOn} <= ${addDays(today, 1)}::date`));
    let task: string | null = null;
    if (d.nextInDays !== null) {
      const title = d.nextTitle || defaultNext(d.result);
      const [t] = await tx.insert(crmTasks).values({ orgId: ctx.orgId, customerId: c.id, title, dueOn: addDays(today, d.nextInDays), visitId: id, createdBy: ctx.userId })
        .returning({ id: crmTasks.id });
      task = t.id;
    }
    // prospect que estava só na lista passa para "em contato" sozinho
    if (c.stage === "lista") await tx.update(customers).set({ crmStage: "contato", updatedAt: new Date() }).where(eq(customers.id, c.id));
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, ip: ctx.ip, action: "crm.visit.created", entityType: "customer", entityId: c.id, data: { visit: id, result: d.result, packsLeft: d.packsLeft, photo: !!photoId, task } });
    return { id, task };
  });
}
const defaultNext = (r: Result) => ({ pediu: "Conferir a entrega e a exposição", vai_pedir: "Fechar o pedido", relacionamento: "Ver como está o giro",
  ausente: "Voltar a visitar", sem_interesse: "Tentar de novo com novidade" })[r];

const taskSchema = z.object({ customerId: z.string().uuid(), title: z.string().trim().min(2, "Escreva o que fazer.").max(200), dueOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida.") });
export async function createTask(actor: Actor, input: z.input<typeof taskSchema>) {
  const d = parseOrThrow(taskSchema, input);
  return runAs(actor, "crm.manage", async (tx, ctx) => {
    await assertInScope(tx, await scopeOf(tx, ctx), d.customerId);
    const [t] = await tx.insert(crmTasks).values({ orgId: ctx.orgId, customerId: d.customerId, title: d.title, dueOn: d.dueOn, createdBy: ctx.userId }).returning();
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, ip: ctx.ip, action: "crm.task.created", entityType: "customer", entityId: d.customerId, data: { task: t.id, title: d.title, dueOn: d.dueOn } });
    return t;
  });
}
export async function setTaskStatus(actor: Actor, id: string, status: "feita" | "cancelada") {
  return runAs(actor, "crm.manage", async (tx, ctx) => {
    const [cur] = await tx.select({ customerId: crmTasks.customerId }).from(crmTasks).where(eq(crmTasks.id, id));
    if (!cur) throw new DomainError("not_found", "Tarefa não encontrada ou já fechada.");
    await assertInScope(tx, await scopeOf(tx, ctx), cur.customerId);
    const [t] = await tx.update(crmTasks).set({ status, doneAt: new Date(), doneBy: ctx.userId })
      .where(and(eq(crmTasks.id, id), eq(crmTasks.status, "aberta"))).returning();
    if (!t) throw new DomainError("not_found", "Tarefa não encontrada ou já fechada.");
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, ip: ctx.ip, action: `crm.task.${status}`, entityType: "customer", entityId: t.customerId, data: { task: id } });
    return t;
  });
}

const prospectSchema = z.object({
  name: z.string().trim().min(2, "Nome da loja.").max(160),
  city: opt(80), uf: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, "UF com 2 letras.").optional().or(z.literal("")).transform((v) => v || null),
  segment: opt(80), contactName: opt(120), whatsapp: opt(30), street: opt(160), number: opt(20), district: opt(80), notes: opt(1000),
  stage: z.enum(["lista", "contato", "amostra", "negociando"]).default("lista"),
});
/** Prospect novo: já nasce como cliente (com etapa). Quando comprar, os pedidos dizem que virou cliente. */
export async function createProspect(actor: Actor, input: z.input<typeof prospectSchema>) {
  const d = parseOrThrow(prospectSchema, input);
  if (d.whatsapp && !normalizePhone(d.whatsapp)) throw new DomainError("validation", "WhatsApp inválido: use DDD + número.", { whatsapp: "Use DDD + número." });
  return runAs(actor, "crm.manage", async (tx, ctx) => {
    const sc = await scopeOf(tx, ctx);
    if (sc.restricted && !sc.sellerId) throw new DomainError("forbidden", "Seu usuário ainda não está ligado a um cadastro de vendedor. Peça ao escritório.");
    const [dup] = await tx.select({ id: customers.id }).from(customers)
      .where(and(isNull(customers.archivedAt), sql`lower(coalesce(${customers.tradeName}, ${customers.name})) = lower(${d.name})`,
        d.city ? sql`lower(coalesce(${customers.city}, '')) = lower(${d.city})` : sql`true`));
    if (dup) throw new DomainError("conflict", "Já existe um cadastro com esse nome nessa cidade.", { name: "Já cadastrado." });
    const [c] = await tx.insert(customers).values({ orgId: ctx.orgId, person: "pj", name: d.name, tradeName: d.name, city: d.city, uf: d.uf,
      segment: d.segment, contactName: d.contactName, whatsapp: d.whatsapp ? normalizePhone(d.whatsapp) : null, street: d.street, number: d.number, district: d.district, notes: d.notes,
      originChannel: "prospeccao", crmStage: d.stage, sellerId: sc.sellerId }).returning({ id: customers.id });   // do vendedor: já nasce na carteira dele
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, ip: ctx.ip, action: "crm.prospect.created", entityType: "customer", entityId: c.id, data: { name: d.name, city: d.city, stage: d.stage } });
    return c;
  });
}

export async function setStage(actor: Actor, id: string, stage: Stage, lostReason?: string | null) {
  if (!(stage in STAGES)) throw new DomainError("validation", "Etapa inválida.");
  if (stage === "perdido" && !lostReason?.trim()) throw new DomainError("validation", "Diga o motivo da perda.", { lostReason: "Obrigatório." });
  return runAs(actor, "crm.manage", async (tx, ctx) => {
    await assertInScope(tx, await scopeOf(tx, ctx), id);
    const [c] = await tx.update(customers).set({ crmStage: stage, crmLostReason: stage === "perdido" ? lostReason!.trim().slice(0, 300) : null, updatedAt: new Date() })
      .where(eq(customers.id, id)).returning({ id: customers.id });
    if (!c) throw new DomainError("not_found", "Cadastro não encontrado.");
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, ip: ctx.ip, action: "crm.stage.changed", entityType: "customer", entityId: id, data: { stage, lostReason: lostReason ?? null } });
  });
}

/** Foto de uma visita (só quem vê o CRM). */
export async function crmPhoto(actor: Actor, id: string) {
  return runAs(actor, "crm.read", async (tx, ctx) => {
    const [a] = (await tx.execute(sql`select a.mime, a.data, a.file_name, v.customer_id from erp.attachments a
      join erp.crm_visits v on v.id = a.entity_id where a.id = ${id}::uuid and a.entity_type = 'crm_visit'`)) as unknown as
      { mime: string; data: Buffer; file_name: string; customer_id: string }[];
    if (!a) throw new DomainError("not_found", "Foto não encontrada.");
    await assertInScope(tx, await scopeOf(tx, ctx), a.customer_id);
    return a;
  });
}

// ---------------------------------------------------------------- área do vendedor (carteira própria)

const ORDER_STATUS_SELLER: Record<string, string> = {
  aberto: "Aguardando o escritório", pago: "Confirmado", em_producao: "Em separação", pronto: "Pronto para envio",
  enviado: "Enviado", entregue: "Entregue", cancelado: "Cancelado",
};

/** Pedidos da carteira do vendedor (os que ele tirou e os dos clientes dele). Quem vê a equipe usa a tela Pedidos. */
export async function myOrders(actor: Actor) {
  return runAs(actor, "crm.read", async (tx, ctx) => {
    const sc = await scopeOf(tx, ctx);
    if (!sc.restricted) return { restricted: false as const, orders: [] };
    if (!sc.sellerId) return { restricted: true as const, noSeller: true, orders: [] };
    const rows = (await tx.execute(sql`
      select o.id, o.number, (o.created_at at time zone ${ctx.timezone})::date::text as day, o.status::text as status, o.total::text as total,
             coalesce(c.trade_name, c.name, o.customer_name) as customer, o.customer_id,
             coalesce((select json_agg(json_build_object('d', i.description, 'q', i.qty, 't', i.total) order by i.description)
                         from erp.order_items i where i.order_id = o.id), '[]') as lines
        from erp.orders o left join erp.customers c on c.id = o.customer_id
       where o.seller_id = ${sc.sellerId}::uuid or c.seller_id = ${sc.sellerId}::uuid
       order by o.created_at desc limit 100`)) as unknown as
      { id: string; number: number; day: string; status: string; total: string; customer: string; customer_id: string | null; lines: { d: string; q: number; t: string }[] }[];
    return { restricted: true as const, noSeller: false, orders: rows.map((r) => ({ ...r, statusLabel: ORDER_STATUS_SELLER[r.status] ?? r.status })) };
  });
}

/** O que o vendedor precisa para tirar um pedido: os clientes da carteira e os produtos vendáveis. */
export async function vendorOrderForm(actor: Actor) {
  return runAs(actor, "crm.manage", async (tx, ctx) => {
    const sc = await scopeOf(tx, ctx);
    const cs = await tx.select({ id: customers.id, name: customers.tradeName, legalName: customers.name, city: customers.city, uf: customers.uf,
      table: customers.priceTableId }).from(customers)
      .where(and(isNull(customers.archivedAt), inScope(sc), or(eq(customers.reseller, true), sql`${customers.crmStage} is not null`)))
      .orderBy(customers.tradeName, customers.name);
    const its = await tx.select({ id: items.id, sku: items.sku, name: items.name }).from(items)
      .where(and(eq(items.sellable, true), isNull(items.archivedAt), sql`${items.price} is not null`)).orderBy(items.sku);
    const packs = await packsOf(tx, its.map((i) => i.id));
    return { customers: cs.map((c) => ({ id: c.id, name: c.name || c.legalName, city: c.city, uf: c.uf, hasTable: !!c.table })),
      items: its.map((i) => ({ ...i, packs: packs.get(i.id) ?? 0 })), restricted: sc.restricted, noSeller: sc.restricted && !sc.sellerId };
  });
}

const vendorOrderSchema = z.object({
  customerId: z.string().uuid("Escolha o cliente."),
  lines: z.array(z.object({ itemId: z.string().uuid(), qty: z.coerce.number().int().min(1).max(10000) })).min(1, "Coloque pelo menos um produto.").max(50),
  notes: opt(1000),
});

/** Prévia do pedido com a tabela do cliente (nada é gravado). */
export async function previewVendorOrder(actor: Actor, input: z.input<typeof vendorOrderSchema>) {
  const d = parseOrThrow(vendorOrderSchema, input);
  return runAs(actor, "crm.manage", async (tx, ctx) => {
    await assertInScope(tx, await scopeOf(tx, ctx), d.customerId);
    const r = await previewPriceTx(tx, ctx.orgId, d.customerId, d.lines);
    return { subtotal: toDecimalString(r.subtotal), packs: r.tableInfo?.pacotinhos ?? null, perPack: r.tableInfo?.precoPacotinho ?? null, table: r.tableInfo?.tabela ?? null };
  });
}

/**
 * Pedido tirado pelo vendedor: entra como rascunho faturado (sem separar estoque), com a tabela de preço do cliente,
 * sem desconto e sem frete. O escritório confere, ajusta se precisar e confirma. Vendedor não mexe em preço.
 */
export async function createVendorOrder(actor: Actor, input: z.input<typeof vendorOrderSchema>) {
  const d = parseOrThrow(vendorOrderSchema, input);
  return runAs(actor, "crm.manage", async (tx, ctx) => {
    const sc = await scopeOf(tx, ctx);
    if (sc.restricted && !sc.sellerId) throw new DomainError("forbidden", "Seu usuário ainda não está ligado a um cadastro de vendedor. Peça ao escritório.");
    const [c] = await tx.select().from(customers).where(and(eq(customers.id, d.customerId), isNull(customers.archivedAt), inScope(sc)));
    if (!c) throw new DomainError("not_found", "Cliente não encontrado na sua carteira.");
    if (!c.priceTableId) throw new DomainError("invalid_state", "Este cliente ainda não tem tabela de preço. Peça ao escritório para definir antes do pedido.");
    const [unit] = await tx.select({ id: units.id }).from(units).where(and(isNull(units.archivedAt), sql`${units.kind} <> 'consignacao'`)).orderBy(units.createdAt).limit(1);
    if (!unit) throw new DomainError("invalid_state", "Nenhuma unidade de saída cadastrada.");
    const digits = (v: string | null) => (v ?? "").replace(/\D/g, "");
    const phone = [digits(c.whatsapp), digits(c.phone)].find((x) => x.length >= 10 && x.length <= 13) ?? null;
    const doc = digits(c.doc);
    const okDoc = doc.length === 11 ? isValidCpf(doc) : doc.length === 14 && isValidCnpj(doc);
    const who = sc.restricted ? "pelo vendedor" : "no CRM";
    const v = validateOrder({
      kind: "pronta_entrega", modality: "faturada", draft: true, channel: "revenda", unitId: unit.id,
      customerId: c.id, sellerId: sc.sellerId ?? c.sellerId, customerName: c.tradeName || c.name, customerEmail: c.email, customerPhone: phone,
      customerDoc: okDoc ? doc : null,
      shippingAddress: { cep: c.cep ?? undefined, logradouro: c.street ?? undefined, numero: c.number ?? undefined, complemento: c.complement ?? undefined,
        bairro: c.district ?? undefined, cidade: c.city ?? undefined, uf: c.uf ?? undefined },
      lines: d.lines.map((l) => ({ itemId: l.itemId, qty: l.qty })), discount: 0, shipping: 0,
      notes: [`Pedido tirado ${who} (CRM): o escritório confere e confirma.`, d.notes].filter(Boolean).join(" "),
    });
    const order = await createOrderTx(tx, ctx, actor, v);
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, ip: ctx.ip, action: "crm.order.created", entityType: "customer", entityId: c.id,
      data: { order: order.id, number: order.number, total: order.total } });
    return { id: order.id, number: order.number, total: order.total };
  });
}

/** Minhas vendas: só os números do próprio vendedor no mês (sem ranking nem comissão dos outros). */
export async function mySales(actor: Actor, month?: string) {
  return runAs(actor, "crm.read", async (tx, ctx) => {
    const sc = await scopeOf(tx, ctx);
    if (!sc.restricted) return { restricted: false as const };
    if (!sc.sellerId) return { restricted: true as const, noSeller: true as const };
    const m = await monthTx(tx, ctx, month);
    const mine = m.bySeller.find((b) => b.key === sc.sellerId);
    const [seller] = await tx.select({ name: sellers.name, pct: sellers.commissionPct, tiers: sellers.commissionTiers }).from(sellers).where(eq(sellers.id, sc.sellerId));
    const goals = m.goals.filter((g) => g.goal.scope === "vendedor" && g.goal.scopeRef === sc.sellerId);
    return { restricted: true as const, noSeller: false as const, month: m.month, isCurrent: m.isCurrent, seller,
      pacotes: mine?.pacotes ?? 0, faturamento: mine?.faturamento ?? 0n, pedidos: mine?.pedidos ?? 0, clientes: mine?.clientes ?? 0, novos: mine?.novos ?? 0,
      commission: mine?.commission ?? 0n, goals: goals.map((g) => ({ label: g.label, money: g.money, target: g.target, done: g.done, pct: g.pct })) };
  });
}
