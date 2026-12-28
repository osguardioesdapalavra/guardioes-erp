/**
 * Números do Comercial: uma leitura das vendas confirmadas do período, e tudo o mais é conta em memória
 * (50 pedidos por dia = 1.500 por mês: leve; quando crescer muito, isto vira uma tabela resumo diária).
 *
 * Venda confirmada (regra combinada com o Daniel em 06/12):
 *   - Venda: na data do pagamento.
 *   - Faturada: na data da venda, mesmo a prazo.
 *   - Consignado: no acerto (o pedido de venda filho do acerto é venda ou faturada).
 *   - Cortesia e a remessa de consignação nunca contam. Cancelado sai.
 * Valor = total sem o frete. Pacotes = pacotinhos dos itens (kit de 3 = 3).
 */
import { sql } from "drizzle-orm";
import type { Tx } from "@/server/db/client";
import { parseMoney, type Cents } from "@/server/lib/money";
import { packsOf } from "@/server/modules/sales/orders";

export const METRICS = {
  pacotes: { label: "Pacotes vendidos", unit: "pacotes", money: false, short: "Pacotes" },
  faturamento: { label: "Faturamento", unit: "R$", money: true, short: "Faturamento" },
  pedidos: { label: "Pedidos", unit: "pedidos", money: false, short: "Pedidos" },
  clientes_ativos: { label: "Clientes que compraram", unit: "clientes", money: false, short: "Clientes ativos" },
  clientes_novos: { label: "Clientes novos", unit: "clientes", money: false, short: "Clientes novos" },
  ticket_medio: { label: "Ticket médio", unit: "R$", money: true, short: "Ticket médio" },
  carteira_ativa: { label: "Lojistas ativos (compraram em 60 dias)", unit: "lojistas", money: false, short: "Carteira ativa" },
} as const;
export type Metric = keyof typeof METRICS;
export const SCOPES = { empresa: "Empresa toda", vendedor: "Vendedor", canal: "Canal", cliente: "Ponto de venda / cliente", segmento: "Segmento", tipo: "Tipo de cliente" } as const;
export const TIPOS = { lojista: "Lojistas", consumidor: "Consumidor final" } as const;
export type Scope = keyof typeof SCOPES;

export type SaleRow = {
  id: string; number: number; day: string; channel: string; embaixador: boolean; sellerId: string | null; customerId: string | null;
  customerName: string; segment: string | null; reseller: boolean; modality: string; net: Cents; packs: number; firstDay: string | null;
  lines: { itemId: string; qty: number; packs: number }[];
};

/** Expressão da data em que a venda passou a contar. */
export const saleDay = (tz: string) =>
  sql`(case when o.modality = 'faturada' then (o.created_at at time zone ${tz})::date else (o.paid_at at time zone ${tz})::date end)`;

/** Vendas confirmadas entre duas datas (inclusive). */
export async function loadSales(tx: Tx, tz: string, from: string, to: string): Promise<SaleRow[]> {
  const day = saleDay(tz);
  const orders = (await tx.execute(sql`
    select o.id, o.number, ${day}::text as day, o.channel::text as channel, o.partner_id is not null as emb, o.seller_id, o.customer_id,
           coalesce(c.trade_name, c.name, o.customer_name) as customer_name, c.segment, coalesce(c.reseller, false) as reseller, o.modality::text as modality,
           (o.total - o.shipping)::text as net,
           (select min(case when x.modality = 'faturada' then (x.created_at at time zone ${tz})::date else (x.paid_at at time zone ${tz})::date end)::text
              from erp.orders x where x.customer_id = o.customer_id and x.status <> 'cancelado' and x.modality in ('venda','faturada')) as first_day
      from erp.orders o left join erp.customers c on c.id = o.customer_id
     where o.status <> 'cancelado' and o.modality in ('venda','faturada') and ${day} between ${from}::date and ${to}::date
     order by 3`)) as unknown as { id: string; number: number; day: string; channel: string; emb: boolean; seller_id: string | null;
       customer_id: string | null; customer_name: string; segment: string | null; reseller: boolean; modality: string; net: string; first_day: string | null }[];
  if (!orders.length) return [];
  const lines = (await tx.execute(sql`
    select oi.order_id, oi.item_id, sum(oi.qty)::int as qty from erp.order_items oi
     where not oi.bonus and oi.order_id in (${sql.join(orders.map((o) => sql`${o.id}::uuid`), sql`, `)}) group by 1, 2`)) as unknown as { order_id: string; item_id: string; qty: number }[];
  const packs = await packsOf(tx, lines.map((l) => l.item_id));
  const byOrder = new Map<string, number>();
  for (const l of lines) byOrder.set(l.order_id, (byOrder.get(l.order_id) ?? 0) + (packs.get(l.item_id) ?? 0) * l.qty);
  return orders.map((o) => ({
    id: o.id, number: o.number, day: o.day, channel: o.channel, embaixador: o.emb, sellerId: o.seller_id, customerId: o.customer_id,
    customerName: o.customer_name, segment: o.segment, reseller: o.reseller, modality: o.modality, net: parseMoney(o.net), packs: byOrder.get(o.id) ?? 0, firstDay: o.first_day,
    lines: lines.filter((l) => l.order_id === o.id).map((l) => ({ itemId: l.item_id, qty: l.qty, packs: (packs.get(l.item_id) ?? 0) * l.qty })),
  }));
}

/**
 * Pacotes que saíram no período sem ser venda: brindes (cortesias e bonificações dentro de pedidos)
 * e consignado entregue ainda a acertar. Não entram em faturamento nem nas metas; servem para ver
 * quantos pacotinhos foram embora de verdade.
 */
export async function loadOutflow(tx: Tx, tz: string, from: string, to: string, sales: SaleRow[]) {
  const day = saleDay(tz);
  const lines = (await tx.execute(sql`
    select 'cortesia' as kind, o.id as order_id, oi.item_id, sum(oi.qty)::int as qty, 0::text as value
      from erp.orders o join erp.order_items oi on oi.order_id = o.id
     where o.status not in ('cancelado', 'aberto') and o.modality = 'cortesia' and (o.created_at at time zone ${tz})::date between ${from}::date and ${to}::date
     group by 1, 2, 3
    union all
    select 'bonus', o.id, oi.item_id, sum(oi.qty)::int, 0::text
      from erp.orders o join erp.order_items oi on oi.order_id = o.id and oi.bonus
     where o.status <> 'cancelado' and o.modality in ('venda','faturada') and ${day} between ${from}::date and ${to}::date
     group by 1, 2, 3
    union all
    -- consignado: o que entrou nos locais "Em consignação" no mês (remessa e reposição; recolher não conta)
    select 'consignado', m.ref_id::uuid, m.item_id, sum(m.qty)::int, 0::text
      from erp.stock_movements m join erp.units u on u.id = m.unit_id and u.kind = 'consignacao'
     where m.kind = 'transferencia' and m.qty > 0 and m.ref_type = 'pedido' and (m.at at time zone ${tz})::date between ${from}::date and ${to}::date
     group by 1, 2, 3`)) as unknown as { kind: string; order_id: string; item_id: string; qty: number; value: string }[];
  const packs = await packsOf(tx, lines.map((l) => l.item_id));
  const sum = (k: string[]) => {
    const ls = lines.filter((l) => k.includes(l.kind));
    const orders = new Set(ls.map((l) => l.order_id));
    const value = [...new Map(ls.map((l) => [l.order_id, parseMoney(l.value)])).values()].reduce((a, v) => a + v, 0n);
    return { pacotes: ls.reduce((a, l) => a + (packs.get(l.item_id) ?? 0) * l.qty, 0), pedidos: orders.size, valor: value };
  };
  const brindes = sum(["cortesia", "bonus"]), consignado = sum(["consignado"]);
  // venda que veio de acerto de consignado: os pacotes já tinham saído na remessa
  const fromSettlement = (await tx.execute(sql`select o.id from erp.orders o where o.parent_order_id is not null and ${day} between ${from}::date and ${to}::date`)) as unknown as { id: string }[];
  const settled = new Set(fromSettlement.map((r) => r.id));
  const vendidos = sales.filter((r) => !settled.has(r.id)).reduce((a, r) => a + r.packs, 0);
  return { vendidos, vendidosTotal: sales.reduce((a, r) => a + r.packs, 0), brindes, consignado, total: vendidos + brindes.pacotes + consignado.pacotes };
}

/** Canal como o Comercial enxerga: site com cupom de Embaixador vira "site_embaixador". */
export const channelKey = (r: Pick<SaleRow, "channel" | "embaixador">) => (r.channel === "site" && r.embaixador ? "site_embaixador" : r.channel);

export function inScope(r: SaleRow, scope: Scope, ref: string | null) {
  switch (scope) {
    case "empresa": return true;
    case "vendedor": return r.sellerId === ref;
    case "canal": return channelKey(r) === ref || (ref === "site_todos" && r.channel === "site");
    case "cliente": return r.customerId === ref;
    case "segmento": return (r.segment ?? "") === (ref ?? "");
    case "tipo": return ref === "lojista" ? r.reseller : !r.reseller;
  }
}

/** Valor de uma métrica num conjunto de vendas. Dinheiro em centavos; o resto em unidades. */
export function measure(rs: SaleRow[], metric: Metric, monthStart?: string): number {
  switch (metric) {
    case "pacotes": return rs.reduce((a, r) => a + r.packs, 0);
    case "faturamento": return Number(rs.reduce((a, r) => a + r.net, 0n));
    case "pedidos": return rs.length;
    case "clientes_ativos": return new Set(rs.map((r) => r.customerId ?? r.customerName)).size;
    case "clientes_novos": return new Set(rs.filter((r) => r.firstDay && (!monthStart || r.firstDay >= monthStart)).map((r) => r.customerId)).size;
    case "ticket_medio": return rs.length ? Math.round(rs.reduce((a, r) => a + Number(r.net), 0) / rs.length) : 0;
    // as vendas dos últimos 60 dias (monthTx carrega a janela): lojistas distintos que compraram
    case "carteira_ativa": return new Set(rs.filter((r) => r.reseller && r.customerId).map((r) => r.customerId)).size;
  }
}

/** Somatório por dia (para a curva do mês). */
export function dailyOf(rs: SaleRow[], metric: Metric) {
  if (metric === "ticket_medio" || metric === "clientes_ativos" || metric === "clientes_novos" || metric === "carteira_ativa") metric = "pedidos";   // curva acumulada só faz sentido para somas
  const days = new Map<string, SaleRow[]>();
  for (const r of rs) days.set(r.day, [...(days.get(r.day) ?? []), r]);
  return [...days.entries()].sort().map(([d, list]) => ({ d, n: measure(list, metric), v: list.reduce((a, r) => a + r.net, 0n), orders: list.length }));
}

/** Agrupa e mede: para rankings por vendedor, canal, cliente, segmento. */
export function groupBy(rs: SaleRow[], key: (r: SaleRow) => string, monthStart?: string) {
  const g = new Map<string, SaleRow[]>();
  for (const r of rs) g.set(key(r), [...(g.get(key(r)) ?? []), r]);
  return [...g.entries()].map(([k, list]) => ({
    key: k, rows: list, pacotes: measure(list, "pacotes"), faturamento: BigInt(measure(list, "faturamento")), pedidos: list.length,
    clientes: measure(list, "clientes_ativos"), novos: measure(list, "clientes_novos", monthStart),
  })).sort((a, b) => Number(b.faturamento - a.faturamento));
}

export const monthEnd = (m: string) => {
  const [y, mo] = m.split("-").map(Number);
  return new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10);
};
export const prevMonth = (m: string) => {
  const [y, mo] = m.split("-").map(Number);
  return mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, "0")}`;
};
