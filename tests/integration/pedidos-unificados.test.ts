/** Pedidos unificados (06/12): clientes, modalidades (venda, faturada, consignação, cortesia), tabela de preço e filtros. */
import { beforeEach, describe, expect, it } from "vitest";
import { listItems } from "@/server/modules/catalog/catalog";
import { seedColecaoOrigem } from "@/server/modules/catalog/seed-origem";
import {
  consignmentDetail, createConsignment, overdueConsignments, restockConsignment, settleConsignment,
} from "@/server/modules/consignment/consignment";
import { createCustomer, getCustomer, listCustomers, updateCustomer } from "@/server/modules/customers/customers";
import { financeOverview } from "@/server/modules/finance/finance";
import { listBalances, moveStock } from "@/server/modules/inventory/inventory";
import { getCompany, listCompanies } from "@/server/modules/organizations/organizations";
import { advanceOrder, cancelOrder, confirmDraft, createOrder, invoiceOrder, getOrder, listOrders, markPaid, orderFormOptions } from "@/server/modules/sales/orders";
import { statusLabel } from "@/server/modules/sales/format";
import { listPriceTables, savePriceTable, tierPrice } from "@/server/modules/sales/pricing";
import { addDays, todayIn } from "@/server/lib/dates";
import { adminSql, makeOrg, resetDb } from "../helpers";

beforeEach(resetDb);
const today = todayIn("America/Sao_Paulo");

async function setup(stock = 200) {
  const o = await makeOrg("Guardiões");
  await seedColecaoOrigem(o.actor);
  const [company] = await listCompanies(o.actor);
  const { units } = await getCompany(o.actor, company.id);
  const all = await listItems(o.actor);
  const id = (sku: string) => all.find((r) => r.item.sku === sku)!.item.id;
  const pac = id("PACOTE-ORIGEM");
  if (stock) await moveStock(o.actor, { itemId: pac, unitId: units[0].id, kind: "entrada", qty: stock, reason: "teste" });
  const bal = async (u: string) => Number((await listBalances(o.actor)).find((b) => b.itemId === pac && b.unitId === u)?.onHand ?? 0);
  return { ...o, unit: units[0].id, id, pac, bal };
}

describe("faixas da tabela de preço", () => {
  it("vale a maior faixa alcançada; abaixo da primeira, catálogo", () => {
    const t = [{ minQty: 30, price: "29.90" }, { minQty: 60, price: "27.90" }, { minQty: 100, price: "24.90" }];
    expect([tierPrice(t, 29), tierPrice(t, 30), tierPrice(t, 99), tierPrice(t, 250)]).toEqual([null, 2990n, 2790n, 2490n]);
  });
});

describe("clientes · ligação automática sem mexer nas vendas digitais", () => {
  it("mesmo CPF ou e-mail vira um cliente só; completa o cadastro sem sobrescrever", async () => {
    const { actor, unit, id } = await setup();
    const base = { kind: "pronta_entrega" as const, unitId: unit, lines: [{ itemId: id("KIT-1"), qty: 1 }] };
    const a = (await createOrder(actor, { ...base, customerName: "Ana Souza", customerEmail: "ana@x.com", channel: "manual" }))!;
    const b = (await createOrder(actor, { ...base, customerName: "Ana S.", customerEmail: "ANA@x.com", customerPhone: "47999990000", channel: "whatsapp",
      shippingAddress: { cep: "88301000", cidade: "Itajaí", uf: "SC" } }))!;
    const c = (await createOrder(actor, { ...base, customerName: "Bia", customerDoc: "52998224725", channel: "mercado_livre", externalRef: "ML-9" }))!;
    expect(a.customerId).toBe(b.customerId);
    expect(c.customerId).not.toBe(a.customerId);
    const ana = await getCustomer(actor, a.customerId!);
    expect(ana.c).toMatchObject({ name: "Ana Souza", email: "ana@x.com", phone: "47999990000", city: "Itajaí", originChannel: "manual" });
    expect(ana.orders).toHaveLength(2);
    const list = await listCustomers(actor, { q: "529982" });
    expect(list.map((r) => r.c.name)).toEqual(["Bia"]);
    // cadastro com CPF duplicado é barrado
    await expect(createCustomer(actor, { name: "Outra", doc: "529.982.247-25" })).rejects.toMatchObject({ code: "conflict" });
  });
});

describe("revenda · tabela por faixas editável", () => {
  it("preço por pacotinho conforme o total; kit conta seus pacotinhos; tabela muda e o pedido antigo não", async () => {
    const { actor, unit, id } = await setup(400);
    const tables = await listPriceTables(actor);
    const revenda = tables.find((t) => t.name === "Revenda")!;
    const loja = await createCustomer(actor, { person: "pj", name: "Livraria Shalom LTDA", doc: "11.222.333/0001-81", priceTableId: revenda.id,
      defaultModality: "faturada", paymentDays: 30, ieStatus: "isento" });
    const mk = (lines: { itemId: string; qty: number }[]) => createOrder(actor, { kind: "pronta_entrega", unitId: unit, channel: "revenda",
      customerId: loja.id, customerName: loja.name, lines });
    const o30 = (await mk([{ itemId: id("KIT-1"), qty: 30 }]))!;
    expect(o30.total).toBe("777.00");                                         // 30 × 25,90 (tabela de 08/12/2026)
    const kits = (await mk([{ itemId: id("KIT-3"), qty: 20 }]))!;             // 60 pacotinhos → 23,90 × 3 por kit
    expect(kits.total).toBe("1434.00");
    const few = (await mk([{ itemId: id("KIT-1"), qty: 10 }]))!;              // abaixo da faixa → catálogo
    expect(few.total).toBe("499.00");

    await savePriceTable(actor, revenda.id, { name: "Revenda", mode: "faixas", tiers: [{ minQty: 30, price: "28,00" }, { minQty: 100, price: "24,90" }] });
    expect((await mk([{ itemId: id("KIT-1"), qty: 30 }]))!.total).toBe("840.00");
    expect((await getOrder(actor, o30.id)).order.total).toBe("777.00");
    await expect(savePriceTable(actor, null, { name: "revenda", mode: "faixas", tiers: [{ minQty: 5, price: "30" }] })).rejects.toMatchObject({ code: "conflict" });
    await expect(savePriceTable(actor, null, { name: "Promo", mode: "faixas", tiers: [] })).rejects.toMatchObject({ code: "validation" });
    const opt = await orderFormOptions(actor);
    expect(opt.items.find((i) => i.id === id("KIT-6"))!.packs).toBe(6);
  });
});

describe("faturada e cortesia", () => {
  it("faturada: confirmada sem pagar, a receber no vencimento, separa e envia; recebe depois sem mudar o fluxo", async () => {
    const { actor, unit, id } = await setup();
    const due = addDays(today, 30);
    const o = (await createOrder(actor, { modality: "faturada", kind: "pronta_entrega", unitId: unit, channel: "revenda", customerName: "Loja X",
      lines: [{ itemId: id("KIT-1"), qty: 2 }], paymentDueOn: due }))!;
    expect(o).toMatchObject({ status: "pago", modality: "faturada", paidAt: null, paymentDueOn: due });
    expect(statusLabel(o.status, o.modality)).toBe("Confirmado");
    const f = await financeOverview(actor, { view: "receber" });
    expect(f.entries.find((x) => x.e.orderId === o.id)!.e).toMatchObject({ status: "aberto", amount: "99.80", dueOn: due });
    await advanceOrder(actor, o.id, "pronto");
    await advanceOrder(actor, o.id, "enviado");
    await markPaid(actor, o.id, { paymentMethod: "pix" });
    expect((await getOrder(actor, o.id)).order).toMatchObject({ status: "enviado" });
  });

  it("cortesia: R$ 0, motivo obrigatório, reserva estoque, sem a receber", async () => {
    const { actor, unit, id, bal } = await setup(10);
    await expect(createOrder(actor, { modality: "cortesia", kind: "pronta_entrega", unitId: unit, customerName: "Pastor João", lines: [{ itemId: id("KIT-3"), qty: 1 }] }))
      .rejects.toMatchObject({ code: "validation" });
    const o = (await createOrder(actor, { modality: "cortesia", kind: "pronta_entrega", unitId: unit, customerName: "Pastor João", courtesyReason: "Brinde da igreja",
      lines: [{ itemId: id("KIT-3"), qty: 1, unitPrice: "109,70" }], discount: "5" }))!;
    expect(o).toMatchObject({ total: "0.00", discount: "0.00", status: "pago", modality: "cortesia" });
    expect(o.notes).toContain("Brinde da igreja");
    const d = await getOrder(actor, o.id);
    expect(d.reservations.filter((r) => r.r.status === "ativa").map((r) => [r.sku, r.r.qty])).toContainEqual(["PACOTE-ORIGEM", "3.000"]);
    expect((await financeOverview(actor)).entries.find((x) => x.e.orderId === o.id)).toBeUndefined();
    await advanceOrder(actor, o.id, "pronto");
    await advanceOrder(actor, o.id, "enviado");
    expect(await bal(unit)).toBe(7);
  });
});

describe("consignação dentro do pedido", () => {
  it("remessa, acerto (vende, recolhe, repõe), venda filha com a receber, um aberto por cliente, encerrar", async () => {
    const { actor, unit, id, pac, bal } = await setup(50);
    const shalom = await createCustomer(actor, { person: "pj", name: "Livraria Shalom", doc: "11222333000181", ieStatus: "isento", city: "Joinville", uf: "sc" });
    const o = await createConsignment(actor, { customerId: shalom.id, fromUnitId: unit, lines: [{ itemId: id("KIT-1"), qty: 30 }], packPrice: "29,90",
      paymentDays: 30, settleRule: "mensal" });
    expect(o).toMatchObject({ modality: "consignacao", status: "enviado", channel: "ponto_venda", total: "897.00", customerId: shalom.id });
    const cu = (await getCustomer(actor, shalom.id)).c;
    expect(cu).toMatchObject({ consignPrice: "29.90", paymentDays: 30, defaultModality: "consignacao" });
    expect([await bal(unit), await bal(cu.consignUnitId!)]).toEqual([20, 30]);
    // não é venda: sem a receber; unidade do cliente não aparece para pedido comum
    expect((await financeOverview(actor)).entries.find((x) => x.e.orderId === o.id)).toBeUndefined();
    expect((await orderFormOptions(actor)).units.map((u) => u.id)).not.toContain(cu.consignUnitId);
    await expect(createConsignment(actor, { customerId: shalom.id, fromUnitId: unit, lines: [{ itemId: id("KIT-1"), qty: 1 }], packPrice: "29,90" }))
      .rejects.toMatchObject({ code: "conflict" });
    await expect(cancelOrder(actor, o.id, "não quero mais")).rejects.toMatchObject({ code: "invalid_state" });

    await expect(settleConsignment(actor, o.id, { settledOn: "2026-11-01", homeUnitId: unit, lines: [{ itemId: pac, counted: 31 }] }))
      .rejects.toMatchObject({ code: "validation" });
    const r = await settleConsignment(actor, o.id, { settledOn: "2026-11-01", homeUnitId: unit, lines: [{ itemId: pac, counted: 8, returned: 2, restock: 10 }] });
    expect(r).toMatchObject({ sold: 22, total: 65780n, left: 16, closed: false });
    expect([await bal(unit), await bal(cu.consignUnitId!)]).toEqual([12, 16]);
    const sale = await getOrder(actor, r.orderId!);
    expect(sale.order).toMatchObject({ modality: "faturada", channel: "ponto_venda", status: "entregue", total: "657.80", paymentDueOn: "2026-12-01",
      parentOrderId: o.id, customerId: shalom.id });
    const f = await financeOverview(actor);
    expect(f.entries.find((x) => x.e.orderId === r.orderId)!.e).toMatchObject({ category: "Vendas consignado", amount: "657.80", dueOn: "2026-12-01" });
    expect((await getOrder(actor, o.id)).order.total).toBe("1196.00");       // 40 levados no total × 29,90

    await restockConsignment(actor, o.id, { fromUnitId: unit, lines: [{ itemId: id("KIT-3"), qty: 2 }] });
    expect(await bal(cu.consignUnitId!)).toBe(22);
    const det = await consignmentDetail(actor, o.id);
    expect(det).toMatchObject({ inCustomer: 22, sold: 22, open: 65780n, packPrice: "29.90", paymentDays: 30, nextOn: "2026-12-02", overdue: true });
    expect((await overdueConsignments(actor)).map((x) => x.id)).toEqual([o.id]);

    // encerrar: vende 2 pago na hora, recolhe o resto
    const r2 = await settleConsignment(actor, o.id, { settledOn: today, homeUnitId: unit, lines: [{ itemId: pac, counted: 20 }],
      paidNow: { paymentMethod: "pix" }, close: true });
    expect(r2).toMatchObject({ sold: 2, total: 5980n, left: 0, closed: true });
    expect((await getOrder(actor, o.id)).order.status).toBe("entregue");
    expect(statusLabel("entregue", "consignacao")).toBe("Encerrado");
    expect(await bal(cu.consignUnitId!)).toBe(0);
    expect((await getOrder(actor, r2.orderId!)).order).toMatchObject({ modality: "venda" });
    // depois de encerrar, pode abrir outro
    await createConsignment(actor, { customerId: shalom.id, fromUnitId: unit, lines: [{ itemId: id("KIT-1"), qty: 5 }], packPrice: "28,00" });

    // abas da lista
    const atacado = await listOrders(actor, { view: "atacado" });
    expect(atacado.every((x) => x.order.modality !== "venda" || x.order.channel === "ponto_venda")).toBe(true);
    expect((await listOrders(actor, { view: "varejo" })).find((x) => x.order.id === o.id)).toBeUndefined();
    expect((await listOrders(actor, { modality: "consignacao" })).length).toBe(2);
    await updateCustomer(actor, shalom.id, { person: "pj", name: "Livraria Shalom", doc: "11222333000181", ieStatus: "isento", segment: "Livraria" });
    expect((await listCustomers(actor, { segment: "Livraria" })).length).toBe(1);
  });
});

describe("site · Embaixador", () => {
  it("filtro Site · Embaixador separa os pedidos do site com cupom de Embaixador", async () => {
    const { actor, unit, id } = await setup();
    const a = (await createOrder(actor, { kind: "pronta_entrega", unitId: unit, channel: "site", customerName: "Cliente A", externalRef: "GP-1", lines: [{ itemId: id("KIT-1"), qty: 1 }] }))!;
    const b = (await createOrder(actor, { kind: "pronta_entrega", unitId: unit, channel: "site", customerName: "Cliente B", externalRef: "GP-2", lines: [{ itemId: id("KIT-1"), qty: 1 }] }))!;
    const admin = adminSql();
    const [p] = await admin`insert into erp.partners (org_id, name) values (${a.orgId}, 'Embaixador Teste') returning id`;
    await admin`update erp.orders set partner_id = ${p.id} where id = ${b.id}`;
    expect((await listOrders(actor, { channel: "site_embaixador" })).map((x) => x.order.id)).toEqual([b.id]);
    expect((await listOrders(actor, { channel: "site" })).map((x) => x.order.id)).toEqual([a.id]);
  });
});

describe("faturada: rascunho, sem estoque e faturamento (07/12)", () => {
  it("lança sem estoque, salva rascunho, confirma, fatura com nota e vira a receber", async () => {
    const { actor, unit, id, pac, bal } = await setup(0);
    // sem estoque: rascunho e pedido confirmado entram (o estoque só é separado em "Separar para envio")
    const draft = (await createOrder(actor, { modality: "faturada", kind: "pronta_entrega", unitId: unit, channel: "revenda", customerName: "Posto Centro",
      lines: [{ itemId: id("KIT-1"), qty: 20 }], paymentDays: 28, draft: true }))!;
    expect(draft).toMatchObject({ status: "aberto", paymentDueOn: null });
    expect(statusLabel(draft.status, draft.modality)).toBe("Rascunho");
    expect((draft.priceDetail as { prazoDias: number }).prazoDias).toBe(28);
    await expect(createOrder(actor, { modality: "venda", kind: "pronta_entrega", unitId: unit, customerName: "X", lines: [{ itemId: id("KIT-1"), qty: 1 }], draft: true }))
      .rejects.toMatchObject({ code: "validation" });
    await expect(invoiceOrder(actor, draft.id, { invoiceNumber: "1", invoicedOn: today, dueOn: today })).rejects.toMatchObject({ code: "invalid_state" });
    const ok = await confirmDraft(actor, draft.id);
    expect(ok).toMatchObject({ status: "pago", paymentDueOn: null });
    await expect(confirmDraft(actor, draft.id)).rejects.toMatchObject({ code: "invalid_state" });

    // faturar: nota + vencimento; vencimento antes da nota é recusado
    await expect(invoiceOrder(actor, draft.id, { invoiceNumber: "123", invoicedOn: today, dueOn: addDays(today, -1) })).rejects.toMatchObject({ code: "validation" });
    const inv = await invoiceOrder(actor, draft.id, { invoiceNumber: "123", invoicedOn: today, dueOn: addDays(today, 28) });
    expect(inv).toMatchObject({ invoiceNumber: "123", invoicedOn: today, paymentDueOn: addDays(today, 28) });
    const fixed = await invoiceOrder(actor, draft.id, { invoiceNumber: "124", invoicedOn: today, dueOn: addDays(today, 30) });
    expect(fixed.invoiceNumber).toBe("124");

    // separar sem estoque avisa; com estoque separa
    await expect(advanceOrder(actor, draft.id, "pronto")).rejects.toMatchObject({ code: "invalid_state" });
    await moveStock(actor, { itemId: pac, unitId: unit, kind: "entrada", qty: 20, reason: "produção" });
    await advanceOrder(actor, draft.id, "pronto");
    await advanceOrder(actor, draft.id, "enviado");
    expect(await bal(unit)).toBe(0);
  });
});

describe("bonificação no pedido (07/12)", () => {
  it("item bonificado: R$ 0, sai do estoque, fora da faixa da tabela e da meta; mesmo item vendido e bonificado", async () => {
    const { actor, unit, id, bal } = await setup(100);
    const o = (await createOrder(actor, { modality: "faturada", kind: "pronta_entrega", unitId: unit, channel: "revenda", customerName: "Posto Centro",
      lines: [{ itemId: id("KIT-1"), qty: 10, unitPrice: "29,90" }, { itemId: id("KIT-1"), qty: 1, bonus: true }], paymentDays: 28 }))!;
    expect(o.total).toBe("299.00");
    expect((o.priceDetail as { bonificacao: string }).bonificacao).toBe("29.90");
    const full = await getOrder(actor, o.id);
    const bonus = full.lines.find((l) => l.line.bonus)!.line;
    expect(bonus).toMatchObject({ qty: 1, unitPrice: "0.00", total: "0.00", refPrice: "29.90" });
    // só bonificação não pode
    await expect(createOrder(actor, { modality: "faturada", kind: "pronta_entrega", unitId: unit, customerName: "X",
      lines: [{ itemId: id("KIT-1"), qty: 1, bonus: true }] })).rejects.toMatchObject({ code: "validation" });
    // cortesia não leva bonificação
    await expect(createOrder(actor, { modality: "cortesia", kind: "pronta_entrega", unitId: unit, customerName: "X", courtesyReason: "brinde",
      lines: [{ itemId: id("KIT-1"), qty: 1 }, { itemId: id("KIT-1"), qty: 1, bonus: true }] })).rejects.toMatchObject({ code: "validation" });
    // separa e envia: as 11 unidades saem do estoque
    await advanceOrder(actor, o.id, "pronto");
    await advanceOrder(actor, o.id, "enviado");
    expect(await bal(unit)).toBe(89);
  });
});
