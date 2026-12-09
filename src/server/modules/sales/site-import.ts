/**
 * Importação dos pedidos do site (osguardioesdapalavra.com.br) — SOMENTE LEITURA: o checkout não muda.
 *
 * Lê o mesmo endpoint do painel /pedidos (GET com o cabeçalho x-senha = SITE_PEDIDOS_SENHA, variável secreta da Netlify)
 * e traz para o ERP os pedidos PAGOS do modo de produção (sem pedidos de teste):
 *   - um pedido do ERP por pedido do site, canal "site", referência externa = GP-XXXXX (não duplica: índice único);
 *   - lote pelo nome do site (Lote Fundador, Lote 2…); lote que não existe é criado com 200 vagas e avisado;
 *   - sem lote (a partir de 09/12/2026, venda de pronta entrega): entra como "Pronta entrega", sem lote;
 *   - preço "explodido" guardado em price_detail (tabela, campanha, cupom, frete, pagamento do Mercado Pago com o líquido);
 *   - estorno no site (refunded/charged_back/cancelled) cancela o pedido no ERP se ele ainda não foi separado.
 * O site é a fonte da verdade até 30/11: o pedido entra pago mesmo acima da capacidade do lote no ERP.
 */
import { importCheckouts, type RecoveryImport } from "./recovery";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { items, orderItems, orders, presaleLots, siteSync, units } from "@/server/db/schema";
import { isValidCpf } from "@/server/lib/documentos";
import { DomainError } from "@/server/lib/errors";
import { parseMoney, toDecimalString, type Cents } from "@/server/lib/money";
import { audit } from "@/server/modules/audit/audit";
import { runAs, type Actor } from "@/server/modules/access/context";
import { logEvent, nextNumber, releaseAll } from "@/server/modules/sales/orders";
import { housekeeping, importPartnersTx, partnerForCouponTx, syncCommissionsTx, type SiteCoupon, type SitePartner } from "@/server/modules/marketing/partners";

const couponCode = (v: unknown) => String(v ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 30) || null;
export const siteUrl = (fn: string) => SITE_ORDERS_URL.replace(/pedidos(\/?)$/, `${fn}$1`);

export const SITE_ORDERS_URL = process.env.SITE_PEDIDOS_URL || "https://osguardioesdapalavra.com.br/.netlify/functions/pedidos";
const KIT_SKU: Record<string, string> = { k1: "KIT-1", k3: "KIT-3", k6: "KIT-6" };
const REFUNDED = new Set(["refunded", "charged_back", "cancelled"]);

/** CPF do pedido do site (campo do checkout desde 03/12 ou o do pagador no Mercado Pago), só se válido. */
function siteCpf(p: { cliente?: { cpf?: string } }) {
  const d = (p.cliente?.cpf ?? "").replace(/\D/g, "");
  return d.length === 11 && isValidCpf(d) ? d : null;
}

/** Pedido como o site guarda (só o que o ERP usa). */
export type SiteOrder = {
  id: string; kit: string; teste?: boolean; modo?: string; status?: string; mp_status?: string | null;
  preco?: number; precoTabela?: number; campanha?: string | null; black?: boolean;
  freteTabela?: number; freteBase?: number; frete?: number; total?: number;
  lote?: number | null; loteNome?: string | null; plaquinha?: boolean; fundador?: boolean;
  cupom?: { codigo: string; rotulo?: string; descProduto?: number; descFrete?: number; parceiro?: string | null; comissaoPct?: number } | null;
  cliente?: { nome?: string; email?: string; whatsapp?: string; cpf?: string };
  endereco?: { cep?: string; rua?: string; numero?: string; complemento?: string; bairro?: string; cidade?: string; uf?: string };
  pagamento?: { id?: number | string; metodo?: string; tipo?: string; parcelas?: number; valor?: number; liquido?: number | null; data?: string };
  criado?: string; rastreio?: string; enviadoEm?: string;
};
export type SitePayload = { pedidos: SiteOrder[]; modo?: string; kits?: Record<string, { frete?: number }> };

export type ImportResult = {
  at: string; created: string[]; canceled: string[]; skipped: number; problems: string[];
  lotsCreated: string[]; paidOnSite: number;
  /** influenciadores, cupons e comissões (fase 2 dos parceiros) */
  partners?: { partners: number; coupons: number; contents: number; legacyPayments: number }; commissions?: number;
  /** Recuperar vendas (pedidos não pagos, lista separada) */
  recovery?: RecoveryImport;
};

const reais = (v: unknown): Cents => parseMoney(Number(v ?? 0).toFixed(2));
const isPaid = (p: SiteOrder) => p.mp_status === "approved" || p.status === "enviado";

/**
 * Preço explodido em centavos, com as fórmulas para pedidos de antes de 17/11 (sem os campos novos):
 * frete = total − (preco − descProduto); freteBase = frete + descFrete; freteTabela = frete do kit; precoTabela = preco.
 */
export function explode(p: SiteOrder, kitFreight?: number) {
  const preco = reais(p.preco), total = reais(p.total);
  const descProduto = reais(p.cupom?.descProduto), descFrete = reais(p.cupom?.descFrete);
  const frete = p.frete !== undefined ? reais(p.frete) : total - (preco - descProduto);
  const freteBase = p.freteBase !== undefined ? reais(p.freteBase) : frete + descFrete;
  const freteTabela = p.freteTabela !== undefined ? reais(p.freteTabela) : reais(kitFreight ?? Number(freteBase) / 100);
  const precoTabela = p.precoTabela !== undefined ? reais(p.precoTabela) : preco;
  return { precoTabela, preco, descProduto, freteTabela, freteBase, descFrete, frete, total,
    ok: preco - descProduto + frete === total && frete >= 0n };
}

export async function fetchSiteOrders(fetcher: typeof fetch = fetch): Promise<SitePayload> {
  const secret = process.env.SITE_PEDIDOS_SENHA;
  if (!secret) throw new DomainError("invalid_state", "Falta a variável SITE_PEDIDOS_SENHA na Netlify do ERP (a mesma senha do /pedidos).");
  let r: Response;
  try {
    r = await fetcher(SITE_ORDERS_URL, { headers: { "x-senha": secret }, cache: "no-store", signal: AbortSignal.timeout(20_000) });
  } catch {
    throw new DomainError("invalid_state", "Não consegui falar com o site agora. Tente de novo em instantes.");
  }
  if (r.status === 401) throw new DomainError("invalid_state", "O site recusou a senha. Confira a variável SITE_PEDIDOS_SENHA na Netlify do ERP.");
  if (!r.ok) throw new DomainError("invalid_state", `O site respondeu com erro (${r.status}).`);
  const d = (await r.json()) as SitePayload;
  if (!Array.isArray(d?.pedidos)) throw new DomainError("invalid_state", "Resposta do site em formato inesperado.");
  return d;
}

/** Importa o que veio do site. Idempotente: rodar de novo não duplica nada. */
export async function importSiteOrders(actor: Actor, payload: SitePayload): Promise<ImportResult> {
  const res: ImportResult = { at: new Date().toISOString(), created: [], canceled: [], skipped: 0, problems: [], lotsCreated: [], paidOnSite: 0 };
  const mode = payload.modo ?? "producao";
  const relevant = payload.pedidos.filter((p) => p && p.id && !p.teste && (p.modo ?? mode) === mode && KIT_SKU[p.kit])
    .sort((a, b) => String(a.pagamento?.data ?? a.criado).localeCompare(String(b.pagamento?.data ?? b.criado)));
  res.paidOnSite = relevant.filter(isPaid).length;

  for (const p of relevant) {
    try {
      await runAs(actor, "sales.manage", async (tx, ctx) => {
        const [existing] = await tx.select().from(orders)
          .where(and(eq(orders.channel, "site"), eq(orders.externalRef, p.id))).limit(1);
        const refunded = REFUNDED.has(String(p.mp_status));

        if (existing) {
          const patch: Partial<typeof orders.$inferInsert> = {};
          // estorno fica registrado mesmo depois de enviado (zera a comissão do influenciador)
          if (refunded && !existing.refundedAt) patch.refundedAt = new Date();
          if (p.cupom && !existing.couponCode) {
            patch.couponCode = couponCode(p.cupom.codigo);
            patch.partnerId = await partnerForCouponTx(tx, p.cupom);
          } else if (p.cupom && !existing.partnerId) {
            const pid = await partnerForCouponTx(tx, p.cupom);
            if (pid) patch.partnerId = pid;
          }
          // CPF que chegou depois (checkout novo ou busca no Mercado Pago): só preenche se o pedido ainda não tem
          const cpf = siteCpf(p);
          if (cpf && !existing.customerDoc) patch.customerDoc = cpf;
          if (Object.keys(patch).length) await tx.update(orders).set({ ...patch, updatedAt: new Date() }).where(eq(orders.id, existing.id));
          // estorno depois de importado: cancela se ainda não foi separado/enviado
          if (refunded && ["pago", "em_producao"].includes(existing.status)) {
            await releaseAll(tx, ctx, existing.id);
            await tx.update(orders).set({ status: "cancelado", canceledAt: new Date(), cancelReason: `Estornado no Mercado Pago (${p.mp_status}).` })
              .where(eq(orders.id, existing.id));
            await logEvent(tx, ctx, existing.id, existing.status as "pago", "cancelado", `Importação do site: pagamento ${p.mp_status}.`);
            res.canceled.push(p.id);
          } else res.skipped++;
          return;
        }
        if (!isPaid(p) || refunded) return;   // só entra pedido pago

        const e = explode(p, payload.kits?.[p.kit]?.frete);
        if (!e.ok) { res.problems.push(`${p.id}: os valores não fecham (preço − cupom + frete ≠ total); não importado.`); return; }

        const [kit] = await tx.select({ id: items.id, name: items.name }).from(items).where(eq(items.sku, KIT_SKU[p.kit])).limit(1);
        if (!kit) { res.problems.push(`${p.id}: o catálogo não tem ${KIT_SKU[p.kit]}.`); return; }
        const [unit] = await tx.select({ id: units.id }).from(units).where(and(isNull(units.archivedAt), sql`${units.kind} <> 'consignacao'`)).orderBy(asc(units.createdAt)).limit(1);
        if (!unit) throw new DomainError("invalid_state", "Cadastre uma unidade antes de importar.");

        // Desde 09/12/2026 o site vende pronta entrega: pedido sem lote (lote e loteNome vazios) entra como "Pronta entrega",
        // sem lote. Pedidos antigos com lote continuam como pré-venda do lote. O estoque é reservado na separação (Pronto), como antes.
        const lotName = (p.loteNome?.trim() || (p.lote ? `Lote ${p.lote}` : "")).slice(0, 80);
        let lot: { id: string } | undefined;
        if (lotName) {
          [lot] = await tx.select({ id: presaleLots.id }).from(presaleLots).where(eq(presaleLots.name, lotName)).limit(1);
          if (!lot) {
            [lot] = await tx.insert(presaleLots).values({ orgId: ctx.orgId, name: lotName, capacity: 200,
              notes: "Criado pela importação do site. Confira a capacidade e as datas." }).returning({ id: presaleLots.id });
            res.lotsCreated.push(lotName);
          }
        }

        const c = p.cliente ?? {}, a = p.endereco ?? {};
        const paidAt = new Date(p.pagamento?.data || p.criado || Date.now());
        const number = await nextNumber(tx, ctx.orgId);
        const notes = [p.plaquinha ? "Leva plaquinha do Lote Fundador." : null, p.status === "enviado" ? `Marcado como enviado no site${p.rastreio ? ` (rastreio ${p.rastreio})` : ""}.` : null]
          .filter(Boolean).join(" ") || null;
        const [o] = await tx.insert(orders).values({
          orgId: ctx.orgId, number, kind: lot ? "pre_venda" : "pronta_entrega", channel: "site", status: "pago", lotId: lot?.id ?? null, unitId: unit.id,
          customerName: (c.nome || "Cliente do site").slice(0, 160).padEnd(2, "."), customerEmail: c.email || null, customerPhone: c.whatsapp || null,
          customerDoc: siteCpf(p),
          shippingAddress: { cep: a.cep, logradouro: a.rua, numero: a.numero, complemento: a.complemento, bairro: a.bairro, cidade: a.cidade, uf: a.uf },
          subtotal: toDecimalString(e.preco), discount: toDecimalString(e.descProduto), shipping: toDecimalString(e.frete), total: toDecimalString(e.total),
          paymentMethod: [p.pagamento?.metodo, p.pagamento?.tipo].filter(Boolean).join(" / ") || "mercado_pago",
          paymentRef: p.pagamento?.id !== undefined ? String(p.pagamento.id) : null, paidAt,
          externalRef: p.id, trackingCode: p.rastreio || null, notes, createdBy: ctx.userId, createdAt: new Date(p.criado || paidAt),
          couponCode: p.cupom ? couponCode(p.cupom.codigo) : null, partnerId: p.cupom ? await partnerForCouponTx(tx, p.cupom) : null,
          priceDetail: {
            origem: "site", precoTabela: toDecimalString(e.precoTabela), preco: toDecimalString(e.preco), campanha: p.campanha ?? (p.black ? "black-friday-2026" : null),
            descontoCampanha: toDecimalString(e.precoTabela - e.preco), cupom: p.cupom ? { codigo: p.cupom.codigo, rotulo: p.cupom.rotulo ?? null,
              descProduto: toDecimalString(e.descProduto), descFrete: toDecimalString(e.descFrete),
              parceiro: p.cupom.parceiro ?? null, comissaoPct: p.cupom.comissaoPct ?? null } : null,
            freteTabela: toDecimalString(e.freteTabela), freteBase: toDecimalString(e.freteBase), frete: toDecimalString(e.frete),
            freteSubsidiadoCampanha: toDecimalString(e.freteTabela - e.freteBase), total: toDecimalString(e.total),
            pagamento: p.pagamento ? { metodo: p.pagamento.metodo ?? null, tipo: p.pagamento.tipo ?? null, parcelas: p.pagamento.parcelas ?? null,
              valor: p.pagamento.valor ?? null, liquido: p.pagamento.liquido ?? null, data: p.pagamento.data ?? null } : null,
            lote: p.lote ?? null, loteNome: p.loteNome ?? null, plaquinha: !!p.plaquinha, fundador: !!p.fundador,
          },
        }).returning();
        await tx.insert(orderItems).values({ orgId: ctx.orgId, orderId: o.id, itemId: kit.id, description: kit.name, qty: 1,
          unitPrice: toDecimalString(e.preco), total: toDecimalString(e.preco) });
        await logEvent(tx, ctx, o.id, null, "aberto", `Importado do site (${p.id}).`);
        await logEvent(tx, ctx, o.id, "aberto", "pago", `Pago no Mercado Pago${p.pagamento?.metodo ? ` (${p.pagamento.metodo})` : ""}.`);
        await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "order.imported", entityType: "order", entityId: o.id,
          data: { channel: "site", ref: p.id, total: toDecimalString(e.total) }, ip: actor.ip });
        res.created.push(p.id);
      });
    } catch (err) {
      res.problems.push(`${p.id}: ${err instanceof Error ? err.message : "erro ao importar"}`);
    }
  }
  return res;
}

/** Influenciadores e cupons do painel do site (mesma senha). Tolerante: se falhar, os pedidos ainda são importados. */
export async function fetchSitePartners(fetcher: typeof fetch = fetch): Promise<{ partners: SitePartner[]; coupons: SiteCoupon[] }> {
  const secret = process.env.SITE_PEDIDOS_SENHA;
  if (!secret) throw new DomainError("invalid_state", "Falta a variável SITE_PEDIDOS_SENHA na Netlify do ERP.");
  const get = async (fn: string) => {
    const r = await fetcher(siteUrl(fn), { headers: { "x-senha": secret }, cache: "no-store", signal: AbortSignal.timeout(20_000) });
    if (!r.ok) throw new DomainError("invalid_state", `O site respondeu ${r.status} em ${fn}.`);
    return r.json() as Promise<Record<string, unknown>>;
  };
  // desde 05/12 o ERP cuida do cadastro: traz o token do Painel do Embaixador, que é guardado só cifrado (importPartnersTx)
  const [p, c] = await Promise.all([get("parceiros"), get("cupons")]);
  if (!Array.isArray(p?.lista) || !Array.isArray(c?.cupons)) throw new DomainError("invalid_state", "Resposta de Embaixadores/cupons em formato inesperado.");
  return { partners: p.lista as SitePartner[], coupons: c.cupons as SiteCoupon[] };
}

/** Busca no site, importa e guarda o resultado (para a tela mostrar quando foi a última vez). */
export async function syncFromSite(actor: Actor, fetcher?: typeof fetch): Promise<ImportResult> {
  let result: ImportResult;
  let partnerInfo: ImportResult["partners"];
  const partnerProblems: string[] = [];
  if (process.env.SITE_PEDIDOS_SENHA) {
    try {
      const d = await fetchSitePartners(fetcher);
      const r = await runAs(actor, "sales.manage", (tx, ctx) => importPartnersTx(tx, ctx, d.partners, d.coupons));
      partnerInfo = { partners: r.partners, coupons: r.coupons, contents: r.contents, legacyPayments: r.legacyPayments };
      partnerProblems.push(...r.problems);
    } catch (e) {
      partnerProblems.push(`Embaixadores: ${e instanceof Error ? e.message : "erro"}`);
    }
  }
  // pede ao site para completar os CPFs dos pedidos antigos com o do pagador no Mercado Pago (cada pedido uma vez só)
  if (process.env.SITE_PEDIDOS_SENHA) {
    try {
      await (fetcher ?? fetch)(SITE_ORDERS_URL, { method: "POST", headers: { "x-senha": process.env.SITE_PEDIDOS_SENHA, "content-type": "application/json" },
        body: JSON.stringify({ acao: "buscar-cpfs" }), cache: "no-store", signal: AbortSignal.timeout(25_000) });
    } catch { /* site antigo ou fora do ar: segue sem */ }
  }
  let payload: SitePayload | null = null;
  try {
    payload = await fetchSiteOrders(fetcher);
    result = await importSiteOrders(actor, payload);
  } catch (e) {
    result = { at: new Date().toISOString(), created: [], canceled: [], skipped: 0, lotsCreated: [], paidOnSite: 0,
      problems: [e instanceof Error ? e.message : "erro"] };
  }
  // Recuperar vendas: lista separada dos não pagos (não toca em pedidos). Se falhar, a importação acima continua valendo.
  if (payload) {
    try { result.recovery = await importCheckouts(actor, payload); }
    catch (e) { result.problems.push(`Recuperar vendas: ${e instanceof Error ? e.message : "erro"}`); }
  }
  result.problems.push(...partnerProblems);
  if (partnerInfo) {
    result.partners = partnerInfo;
    try {
      result.commissions = (await runAs(actor, "sales.manage", (tx, ctx) => syncCommissionsTx(tx, ctx))).created;
      await housekeeping(actor);
    } catch (e) { result.problems.push(`Comissões: ${e instanceof Error ? e.message : "erro"}`); }
  }
  await runAs(actor, "sales.manage", async (tx, ctx) => {
    await tx.insert(siteSync).values({ orgId: ctx.orgId, lastRunAt: new Date(), lastResult: result })
      .onConflictDoUpdate({ target: siteSync.orgId, set: { lastRunAt: new Date(), lastResult: result, updatedAt: new Date() } });
  });
  return result;
}

export async function getSiteSync(actor: Actor) {
  return runAs(actor, "sales.read", async (tx, ctx) => {
    const [s] = await tx.select().from(siteSync).where(eq(siteSync.orgId, ctx.orgId));
    return { autoImport: s?.autoImport ?? false, lastRunAt: s?.lastRunAt ?? null, lastResult: (s?.lastResult ?? null) as ImportResult | null,
      configured: !!process.env.SITE_PEDIDOS_SENHA };
  });
}

export async function setAutoImport(actor: Actor, on: boolean) {
  return runAs(actor, "sales.manage", async (tx, ctx) => {
    await tx.insert(siteSync).values({ orgId: ctx.orgId, autoImport: on })
      .onConflictDoUpdate({ target: siteSync.orgId, set: { autoImport: on, updatedAt: new Date() } });
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "site_sync.auto", entityType: "site_sync", entityId: ctx.orgId,
      data: { on }, ip: actor.ip });
  });
}

/** Ao abrir o painel: se a importação automática estiver ligada e a última foi há mais de 10 minutos. */
export async function shouldAutoSync(actor: Actor) {
  const s = await getSiteSync(actor);
  return s.configured && s.autoImport && (!s.lastRunAt || Date.now() - new Date(s.lastRunAt).getTime() > 10 * 60_000);
}
