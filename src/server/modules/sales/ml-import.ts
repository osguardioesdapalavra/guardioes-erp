/**
 * Importação da planilha de vendas do Mercado Livre ("Baixar arquivo Excel de vendas" em Vendas).
 * Enquanto a integração pela API não é liberada, é o caminho de um clique por dia.
 *
 * - Um pedido do ERP por número de venda do ML (canal "mercado_livre", referência = nº da venda): não duplica.
 * - SKU do anúncio → item do ERP pela tabela channel_skus (ou SKU igual ao do ERP). SKU desconhecido não entra:
 *   o relatório lista para ligar uma vez e importar de novo.
 * - Situação: pronta para enviar → "pago" (passa pela separação normal); a caminho → "enviado"; entregue → "entregue".
 *   Venda já enviada antes de importar NÃO baixa estoque (saiu antes do controle); fica dito nas observações.
 * - Cancelada/devolvida: não entra; se já tinha entrado e ainda não foi separada, é cancelada.
 * - Preço explodido em price_detail: receita, tarifa de venda, envio pago pelo vendedor, descontos, líquido (Total),
 *   mês de faturamento das tarifas, anúncio e tipo (Clássico/Premium). A data de liberação do dinheiro não vem na
 *   planilha: entra pela integração ou pelo financeiro (Etapa 4).
 */
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { channelSkus, items, orderItems, orders, units } from "@/server/db/schema";
import { DomainError } from "@/server/lib/errors";
import { divRoundHalfEven, parseMoney, toDecimalString, type Cents } from "@/server/lib/money";
import { readFirstSheet, XlsxError, type Cell } from "@/server/lib/xlsx";
import { audit } from "@/server/modules/audit/audit";
import { runAs, type Actor } from "@/server/modules/access/context";
import { logEvent, nextNumber, releaseAll } from "@/server/modules/sales/orders";

const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const UF: Record<string, string> = {
  "acre": "AC", "alagoas": "AL", "amapá": "AP", "amazonas": "AM", "bahia": "BA", "ceará": "CE", "distrito federal": "DF",
  "espírito santo": "ES", "goiás": "GO", "maranhão": "MA", "mato grosso": "MT", "mato grosso do sul": "MS", "minas gerais": "MG",
  "pará": "PA", "paraíba": "PB", "paraná": "PR", "pernambuco": "PE", "piauí": "PI", "rio de janeiro": "RJ",
  "rio grande do norte": "RN", "rio grande do sul": "RS", "rondônia": "RO", "roraima": "RR", "santa catarina": "SC",
  "são paulo": "SP", "sergipe": "SE", "tocantins": "TO",
};

export type MlSale = {
  number: string; soldAt: string; state: string; status: "pago" | "enviado" | "entregue" | "cancelado";
  units: number; revenue: Cents; saleFee: Cents; buyerShipping: Cents; shippingFee: Cents; discounts: Cents; refunds: Cents; net: Cents;
  billingMonth: string | null; sku: string | null; listing: string | null; title: string | null; listingType: string | null;
  buyer: string; doc: string | null; address: string | null; city: string | null; uf: string | null; cep: string | null;
  shippedAt: string | null; deliveredAt: string | null; tracking: string | null; shipmentId: string | null;
};

const s = (v: Cell | undefined) => (v === null || v === undefined ? "" : String(v).trim());
const money = (v: Cell | undefined): Cents => {
  const t = s(v);
  if (!t) return 0n;
  const n = typeof v === "number" ? v : Number(t.replace(/\./g, "").replace(",", "."));
  return Number.isFinite(n) ? parseMoney(n.toFixed(2)) : 0n;
};
const pad = (n: number) => String(n).padStart(2, "0");

/** "11 de novembro de 2026 09:51 hs." → 2026-11-11T09:51:00-03:00 (hora de Brasília, como o ML mostra). */
export function parseMlDate(text: string, fallbackYear?: number): string | null {
  const t = text.toLowerCase();
  const m = t.match(/(\d{1,2}) de ([a-zç]+)(?: de (\d{4}))?\D*(\d{1,2}):(\d{2})/);
  if (!m) return null;
  const month = MONTHS.indexOf(m[2]);
  if (month < 0) return null;
  const year = m[3] ? Number(m[3]) : fallbackYear;
  if (!year) return null;
  return `${year}-${pad(month + 1)}-${pad(Number(m[1]))}T${pad(Number(m[4]))}:${m[5]}:00-03:00`;
}

/** Lê a planilha do ML. Acha o cabeçalho pela coluna "N.º de venda" (o arquivo tem linhas de aviso em cima). */
export function parseMlSheet(buf: Buffer): MlSale[] {
  let rows: Cell[][];
  try { rows = readFirstSheet(buf); } catch (e) {
    throw new DomainError("validation", e instanceof XlsxError ? e.message : "Não consegui ler a planilha.");
  }
  const h = rows.findIndex((r) => s(r[0]).toLowerCase().startsWith("n.º de venda") || s(r[0]).toLowerCase().startsWith("nº de venda"));
  if (h < 0) throw new DomainError("validation", "Esta não parece a planilha de vendas do Mercado Livre (não achei a coluna \"N.º de venda\").");
  const head = rows[h].map((c) => s(c).toLowerCase());
  const col = (name: string, nth = 0) => {
    const idx = head.flatMap((x, i) => (x === name.toLowerCase() ? [i] : []));
    return idx[nth] ?? -1;
  };
  const after = (name: string, anchor: string) => { const a = col(anchor); return head.findIndex((x, i) => i > a && x === name.toLowerCase()); };
  const C = {
    number: col("N.º de venda"), date: col("Data de venda"), state: col("Estado"), units: col("Unidades"),
    revenue: col("Receita por produtos (BRL)"), saleFee: col("Tarifa de venda e impostos (BRL)"), buyerShip: col("Receita por envio (BRL)"),
    shipFee: col("Tarifas de envio (BRL)"), discounts: col("Descontos e bônus"), refunds: col("Cancelamentos e reembolsos (BRL)"),
    total: col("Total (BRL)"), billing: col("Mês de faturamento das suas tarifas"), sku: col("SKU"), listing: col("# de anúncio"),
    title: col("Título do anúncio"), type: col("Tipo de anúncio"), buyer: col("Comprador"), cpf: col("CPF"),
    address: after("Endereço", "Comprador"), city: col("Cidade"), uf: after("Estado", "Comprador"), cep: col("CEP"),
    shipped: col("Data a caminho"), delivered: col("Data de entrega"), shipment: col("Identificador do envio"), tracking: col("Número de rastreamento"),
    docAlt: col("Tipo e número do documento"), nameAlt: col("Dados pessoais ou da empresa"),
  };
  for (const k of ["number", "date", "state", "revenue", "total"] as const) {
    if (C[k] < 0) throw new DomainError("validation", "A planilha do Mercado Livre mudou de formato: falta uma coluna esperada. Me avise para ajustar.");
  }
  const get = (r: Cell[], i: number) => (i < 0 ? undefined : r[i]);
  const bySale = new Map<string, MlSale>();
  for (const r of rows.slice(h + 1)) {
    const number = s(get(r, C.number)).replace(/\D/g, "");
    if (!number) continue;
    const soldAt = parseMlDate(s(get(r, C.date)));
    if (!soldAt) continue;
    const year = Number(soldAt.slice(0, 4));
    const state = s(get(r, C.state));
    const st = state.toLowerCase();
    const refunds = money(get(r, C.refunds));
    const status: MlSale["status"] = /cancel|devol|reembols|não entregue|mediação perdida/.test(st) || refunds < 0n ? "cancelado"
      : /entregue/.test(st) ? "entregue" : /caminho|enviad|trânsito|transito|retirar/.test(st) ? "enviado" : "pago";
    const fixDate = (v: Cell | undefined) => { const t = s(v); return t ? parseMlDate(t.replace("|", ""), year) : null; };
    const cpf = s(get(r, C.cpf)).replace(/\D/g, "") || s(get(r, C.docAlt)).replace(/\D/g, "");
    const ufName = s(get(r, C.uf)).toLowerCase();
    const row: MlSale = {
      number, soldAt, state, status, units: Math.max(1, Math.round(Number(get(r, C.units) ?? 1)) || 1),
      revenue: money(get(r, C.revenue)), saleFee: -money(get(r, C.saleFee)), buyerShipping: money(get(r, C.buyerShip)),
      shippingFee: -money(get(r, C.shipFee)), discounts: money(get(r, C.discounts)), refunds, net: money(get(r, C.total)),
      billingMonth: s(get(r, C.billing)) || null, sku: s(get(r, C.sku)) || null, listing: s(get(r, C.listing)) || null,
      title: s(get(r, C.title)) || null, listingType: s(get(r, C.type)) || null,
      buyer: s(get(r, C.buyer)) || s(get(r, C.nameAlt)) || "Comprador do Mercado Livre",
      doc: cpf.length === 11 || cpf.length === 14 ? cpf : null,
      address: s(get(r, C.address)) || null, city: s(get(r, C.city)) || null, uf: UF[ufName] ?? (ufName.length === 2 ? ufName.toUpperCase() : null),
      cep: s(get(r, C.cep)).replace(/\D/g, "") || null,
      shippedAt: fixDate(get(r, C.shipped)), deliveredAt: fixDate(get(r, C.delivered)),
      tracking: s(get(r, C.tracking)) || null, shipmentId: s(get(r, C.shipment)) || null,
    };
    const prev = bySale.get(number);
    if (!prev) bySale.set(number, row);
    else {   // venda com mais de uma linha (pacote): soma os valores na mesma venda
      for (const k of ["revenue", "saleFee", "buyerShipping", "shippingFee", "discounts", "refunds", "net"] as const) prev[k] += row[k];
      prev.units += row.units;
    }
  }
  return [...bySale.values()].sort((a, b) => a.soldAt.localeCompare(b.soldAt));
}

export type MlImportResult = {
  created: string[]; canceled: string[]; skipped: number; ignoredCanceled: number;
  unmapped: { sku: string; title: string | null }[]; problems: string[];
};

/** Importa as vendas lidas da planilha. Idempotente pela referência (nº da venda). */
export async function importMlSales(actor: Actor, sales: MlSale[]): Promise<MlImportResult> {
  const res: MlImportResult = { created: [], canceled: [], skipped: 0, ignoredCanceled: 0, unmapped: [], problems: [] };
  for (const v of sales) {
    try {
      await runAs(actor, "sales.manage", async (tx, ctx) => {
        const [existing] = await tx.select().from(orders)
          .where(and(eq(orders.channel, "mercado_livre"), eq(orders.externalRef, v.number))).limit(1);
        if (existing) {
          if (v.status === "cancelado" && ["pago", "em_producao"].includes(existing.status)) {
            await releaseAll(tx, ctx, existing.id);
            await tx.update(orders).set({ status: "cancelado", canceledAt: new Date(), cancelReason: `Mercado Livre: ${v.state}.` }).where(eq(orders.id, existing.id));
            await logEvent(tx, ctx, existing.id, existing.status as "pago", "cancelado", `Planilha do Mercado Livre: ${v.state}.`);
            res.canceled.push(v.number);
          } else res.skipped++;
          return;
        }
        if (v.status === "cancelado") { res.ignoredCanceled++; return; }
        if (!v.sku) { res.problems.push(`Venda ${v.number}: o anúncio não tem SKU no Mercado Livre; ponha o SKU no anúncio ou lance à mão.`); return; }

        const [map] = await tx.select({ itemId: channelSkus.itemId }).from(channelSkus)
          .where(and(eq(channelSkus.channel, "mercado_livre"), eq(channelSkus.externalSku, v.sku))).limit(1);
        const [item] = map
          ? await tx.select({ id: items.id, sku: items.sku, name: items.name }).from(items).where(eq(items.id, map.itemId)).limit(1)
          : await tx.select({ id: items.id, sku: items.sku, name: items.name }).from(items).where(and(eq(items.sku, v.sku), isNull(items.archivedAt))).limit(1);
        if (!item) {
          if (!res.unmapped.some((u) => u.sku === v.sku)) res.unmapped.push({ sku: v.sku, title: v.title });
          return;
        }
        const [unit] = await tx.select({ id: units.id }).from(units).where(and(isNull(units.archivedAt), sql`${units.kind} <> 'consignacao'`)).orderBy(asc(units.createdAt)).limit(1);
        if (!unit) throw new DomainError("invalid_state", "Cadastre uma unidade antes de importar.");

        const unitPrice = divRoundHalfEven(v.revenue, BigInt(v.units));
        const lineTotal = unitPrice * BigInt(v.units);
        const discount = lineTotal > v.revenue ? lineTotal - v.revenue : 0n;     // centavo de arredondamento
        const shipping = v.buyerShipping > 0n ? v.buyerShipping : 0n;
        const total = lineTotal - discount + shipping + (v.revenue > lineTotal ? v.revenue - lineTotal : 0n);
        const subtotal = lineTotal + (v.revenue > lineTotal ? v.revenue - lineTotal : 0n);
        const soldAt = new Date(v.soldAt);
        const shippedBefore = v.status !== "pago";
        const number = await nextNumber(tx, ctx.orgId);
        const [o] = await tx.insert(orders).values({
          orgId: ctx.orgId, number, kind: "pronta_entrega", channel: "mercado_livre", status: v.status, unitId: unit.id,
          customerName: v.buyer.slice(0, 160).padEnd(2, "."), customerDoc: v.doc,
          shippingAddress: { cep: v.cep ?? undefined, logradouro: v.address?.slice(0, 200), cidade: v.city ?? undefined, uf: v.uf ?? undefined },
          subtotal: toDecimalString(subtotal), discount: toDecimalString(discount), shipping: toDecimalString(shipping), total: toDecimalString(total),
          paymentMethod: "Mercado Livre", paymentRef: v.number, paidAt: soldAt, externalRef: v.number,
          trackingCode: v.tracking, shippedAt: v.shippedAt ? new Date(v.shippedAt) : shippedBefore ? soldAt : null,
          deliveredAt: v.deliveredAt && v.status === "entregue" ? new Date(v.deliveredAt) : null,
          notes: shippedBefore ? "Importado da planilha do Mercado Livre já enviado: o estoque não foi baixado no ERP (saiu antes do controle)." : null,
          createdBy: ctx.userId, createdAt: soldAt,
          priceDetail: {
            origem: "mercado_livre_planilha", preco: toDecimalString(v.revenue), unidades: v.units,
            tarifaVenda: toDecimalString(v.saleFee), tarifaEnvio: toDecimalString(v.shippingFee), freteComprador: toDecimalString(v.buyerShipping),
            descontosBonus: toDecimalString(v.discounts), liquido: toDecimalString(v.net), mesFaturamentoTarifas: v.billingMonth,
            anuncio: v.listing, titulo: v.title, tipoAnuncio: v.listingType, skuCanal: v.sku, envioId: v.shipmentId, situacaoMl: v.state,
          },
        }).returning();
        await tx.insert(orderItems).values({ orgId: ctx.orgId, orderId: o.id, itemId: item.id, description: `${item.sku} · ${item.name}`,
          qty: v.units, unitPrice: toDecimalString(unitPrice), total: toDecimalString(lineTotal) });
        await logEvent(tx, ctx, o.id, null, "aberto", `Importado da planilha do Mercado Livre (venda ${v.number}).`);
        await logEvent(tx, ctx, o.id, "aberto", "pago", "Pago no Mercado Livre.");
        if (v.status !== "pago") await logEvent(tx, ctx, o.id, "pago", v.status, `Mercado Livre: ${v.state}.${v.tracking ? ` Rastreio ${v.tracking}.` : ""}`);
        await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "order.imported", entityType: "order", entityId: o.id,
          data: { channel: "mercado_livre", ref: v.number, total: toDecimalString(total), net: toDecimalString(v.net) }, ip: actor.ip });
        res.created.push(v.number);
      });
    } catch (e) {
      res.problems.push(`Venda ${v.number}: ${e instanceof Error ? e.message : "erro ao importar"}`);
    }
  }
  return res;
}

// ---------------------------------------------------------------- SKUs dos anúncios

export async function listChannelSkus(actor: Actor) {
  return runAs(actor, "sales.read", async (tx) => tx.select({ m: channelSkus, sku: items.sku, name: items.name })
    .from(channelSkus).innerJoin(items, eq(items.id, channelSkus.itemId)).orderBy(asc(channelSkus.channel), asc(channelSkus.externalSku)));
}

export async function mapChannelSku(actor: Actor, input: { channel: "mercado_livre" | "shopee" | "tiktok"; externalSku: string; itemId: string; title?: string | null }) {
  const sku = input.externalSku.trim();
  if (!sku || sku.length > 80) throw new DomainError("validation", "SKU inválido.");
  return runAs(actor, "sales.manage", async (tx, ctx) => {
    const [it] = await tx.select({ id: items.id }).from(items).where(eq(items.id, input.itemId)).limit(1);
    if (!it) throw new DomainError("validation", "Escolha o item do catálogo.");
    await tx.insert(channelSkus).values({ orgId: ctx.orgId, channel: input.channel, externalSku: sku, itemId: it.id, title: input.title ?? null })
      .onConflictDoUpdate({ target: [channelSkus.orgId, channelSkus.channel, channelSkus.externalSku], set: { itemId: it.id, updatedAt: new Date() } });
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "channel_sku.mapped", entityType: "channel_sku",
      data: { channel: input.channel, sku, itemId: it.id }, ip: actor.ip });
  });
}

