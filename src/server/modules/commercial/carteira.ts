/**
 * Carteira de lojistas (Plano Comercial 2027, 22/12/2026).
 *
 * Para cada lojista (cliente marcado como revendedor), a partir das vendas confirmadas (mesma regra do Comercial):
 *   - Nível A/B/C pela média de pacotes por mês nos últimos 90 dias (A ≥ 20, B ≥ 10, C abaixo). Plano: 20% A, 30% B, 50% C.
 *   - Próxima compra prevista = última compra + intervalo médio entre os pedidos (sem histórico: 30 dias).
 *   - Situação: recomprar (prevista em até 7 dias ou atrasada), em dia, em risco (45 a 60 dias sem comprar),
 *     perdido (mais de 60), nunca comprou, ou consignado (tem pacotes na loja: não conta como perdido).
 *   - Ativo = comprou nos últimos 60 dias (ou tem consignado aberto). É a "carteira ativa" das metas.
 * Só lê. A mensagem pronta abre o WhatsApp para a pessoa revisar e enviar; nada é enviado sozinho.
 */
import { and, eq, isNull, lte, or, gte, sql } from "drizzle-orm";
import type { Tx } from "@/server/db/client";
import { customers, goals, sellers } from "@/server/db/schema";
import { addDays, todayIn } from "@/server/lib/dates";
import { runAs, type Actor } from "@/server/modules/access/context";
import { firstName, normalizePhone, waLink } from "@/server/modules/sales/whatsapp";
import { loadSales } from "./metrics";

export const LEVEL_A = 20;
export const LEVEL_B = 10;
export const RISK_DAYS = 45;
export const LOST_DAYS = 60;
const DEFAULT_GAP = 30;

export type Level = "A" | "B" | "C";
export type Situation = "recomprar" | "em_dia" | "risco" | "perdido" | "nunca" | "consignado";
export const SITUATIONS: Record<Situation, { label: string; badge: string }> = {
  recomprar: { label: "Recomprar agora", badge: "warn" },
  em_dia: { label: "Em dia", badge: "ok" },
  risco: { label: "Em risco", badge: "danger" },
  perdido: { label: "Parou de comprar", badge: "danger" },
  nunca: { label: "Nunca comprou", badge: "info" },
  consignado: { label: "Consignado na loja", badge: "info" },
};

const days = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);

/** A conta de um lojista. Puro: recebe as compras (dia e pacotes) e hoje. */
export function assess(buys: { day: string; packs: number }[], today: string, openConsign = 0) {
  const list = [...buys].sort((a, b) => a.day.localeCompare(b.day));
  const first = list[0]?.day ?? null;
  const last = list.at(-1)?.day ?? null;
  const since90 = addDays(today, -89);
  const packs90 = list.filter((b) => b.day >= since90).reduce((a, b) => a + b.packs, 0);
  // quem começou há menos de 90 dias: divide pelos meses desde a 1ª compra (mínimo 1 mês)
  const months = first ? Math.min(3, Math.max(1, Math.round((days(first, today) + 1) / 30))) : 3;
  const perMonth = Math.round((packs90 / months) * 10) / 10;
  const level: Level | null = list.length === 0 ? null : perMonth >= LEVEL_A ? "A" : perMonth >= LEVEL_B ? "B" : "C";
  const orderDays = [...new Set(list.map((b) => b.day))];
  const gaps = orderDays.slice(1).map((d, i) => days(orderDays[i], d)).filter((g) => g > 0);
  const gap = gaps.length ? Math.round(gaps.reduce((a, g) => a + g, 0) / gaps.length) : DEFAULT_GAP;
  const since = last ? days(last, today) : null;
  const nextOn = last ? addDays(last, gap) : null;
  let situation: Situation;
  if (openConsign > 0) situation = "consignado";
  else if (since === null) situation = "nunca";
  else if (since > LOST_DAYS) situation = "perdido";
  else if (since >= RISK_DAYS) situation = "risco";
  else if (nextOn! <= addDays(today, 7)) situation = "recomprar";
  else situation = "em_dia";
  const active = openConsign > 0 || (since !== null && since <= LOST_DAYS);
  return { first, last, since, packs90, perMonth, level, gap, nextOn, situation, active, orders: orderDays.length };
}

const MSG: Partial<Record<Situation, string>> = {
  recomprar: `Oi, {nome}! Aqui é o Daniel, dos Guardiões da Palavra 😊
Passando para saber como estão as vendas dos Guardiões aí na {loja}. Já está na hora da reposição? Se quiser, já separo a próxima Booster Box para você.`,
  em_dia: `Oi, {nome}! Aqui é o Daniel, dos Guardiões da Palavra 😊
Como estão as vendas dos Guardiões aí na {loja}? Se precisar de material de divulgação ou de reposição, é só me chamar.`,
  risco: `Oi, {nome}! Aqui é o Daniel, dos Guardiões da Palavra 😊
Faz um tempinho que a gente não se fala. Como foram as vendas dos Guardiões aí na {loja}? Se precisar repor, tenho Booster Box pronta para envio.`,
  perdido: `Oi, {nome}! Aqui é o Daniel, dos Guardiões da Palavra 😊
Sentimos falta da {loja}! Queria entender como foi a experiência com os Guardiões e se posso ajudar em alguma coisa para voltarem a vender.`,
  nunca: `Oi, {nome}! Aqui é o Daniel, dos Guardiões da Palavra 😊
Vi que a {loja} está cadastrada como revendedora. Posso te ajudar com o primeiro pedido? O mínimo é 2 Booster Box (30 pacotinhos).`,
};

export function carteiraMessage(situation: Situation, contact: string | null, store: string) {
  const body = MSG[situation] ?? MSG.em_dia!;
  return body.replace("{nome}", firstName(contact) || "tudo bem").replace("{loja}", store);
}

async function openConsignByCustomer(tx: Tx) {
  const rows = (await tx.execute(sql`
    select o.customer_id, coalesce(sum(b.on_hand), 0)::int as packs
      from erp.orders o join erp.stock_balances b on b.unit_id = o.unit_id and b.on_hand > 0
     where o.modality = 'consignacao' and o.status = 'enviado' and o.customer_id is not null
     group by 1`)) as unknown as { customer_id: string; packs: number }[];
  return new Map(rows.map((r) => [r.customer_id, r.packs]));
}

/** A carteira inteira, com o resumo para comparar com o Plano Comercial. */
export async function carteira(actor: Actor) {
  return runAs(actor, "sales.read", async (tx, ctx) => {
    const today = todayIn(ctx.timezone);
    const month = today.slice(0, 7);
    const m1 = `${month}-01`;
    const [cs, sl, sales, consign, gs] = await Promise.all([
      tx.select({ id: customers.id, name: customers.name, tradeName: customers.tradeName, contactName: customers.contactName, whatsapp: customers.whatsapp,
        phone: customers.phone, city: customers.city, uf: customers.uf, segment: customers.segment, sellerId: customers.sellerId })
        .from(customers).where(and(eq(customers.reseller, true), isNull(customers.archivedAt))),
      tx.select({ id: sellers.id, name: sellers.name }).from(sellers),
      loadSales(tx, ctx.timezone, addDays(today, -364), today),
      openConsignByCustomer(tx),
      tx.select().from(goals).where(and(lte(goals.fromMonth, m1), or(isNull(goals.toMonth), gte(goals.toMonth, m1)))),
    ]);
    const sellerName = new Map(sl.map((s) => [s.id, s.name]));
    const buys = new Map<string, { day: string; packs: number }[]>();
    for (const r of sales) if (r.customerId) buys.set(r.customerId, [...(buys.get(r.customerId) ?? []), { day: r.day, packs: r.packs }]);
    const list = cs.map((c) => {
      const store = c.tradeName || c.name;
      const a = assess(buys.get(c.id) ?? [], today, consign.get(c.id) ?? 0);
      const phone = normalizePhone(c.whatsapp) ?? normalizePhone(c.phone);
      return { id: c.id, name: store, legalName: c.name, city: c.city, uf: c.uf, segment: c.segment, seller: c.sellerId ? sellerName.get(c.sellerId) ?? null : null,
        consign: consign.get(c.id) ?? 0, phone, wa: phone ? waLink(phone, carteiraMessage(a.situation, c.contactName ?? null, store)) : null, ...a };
    });
    const order: Record<Situation, number> = { recomprar: 0, risco: 1, perdido: 2, nunca: 3, consignado: 4, em_dia: 5 };
    list.sort((x, y) => order[x.situation] - order[y.situation] || (x.nextOn ?? "9").localeCompare(y.nextOn ?? "9") || x.name.localeCompare(y.name));
    const active = list.filter((l) => l.active);
    const withLevel = active.filter((l) => l.level);
    const count = (s: Situation) => list.filter((l) => l.situation === s).length;
    const goalOf = (metric: string, scope: string, ref: string | null) => gs.find((g) => g.metric === metric && g.scope === scope && (g.scopeRef ?? null) === ref);
    const g = goalOf("carteira_ativa", "empresa", null) ?? goalOf("carteira_ativa", "tipo", "lojista");
    const gNovos = goalOf("clientes_novos", "tipo", "lojista");
    return {
      today, list,
      summary: {
        total: list.length, active: active.length, activeGoal: g ? Number(g.target) : null,
        levels: { A: withLevel.filter((l) => l.level === "A").length, B: withLevel.filter((l) => l.level === "B").length, C: withLevel.filter((l) => l.level === "C").length },
        pctA: withLevel.length ? Math.round((withLevel.filter((l) => l.level === "A").length / withLevel.length) * 100) : 0,
        recomprar: count("recomprar"), risco: count("risco"), perdido: count("perdido"), nunca: count("nunca"), consignado: count("consignado"),
        novosMes: list.filter((l) => l.first && l.first >= m1).length, novosGoal: gNovos ? Number(gNovos.target) : null,
      },
    };
  });
}
