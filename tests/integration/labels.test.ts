import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { listItems } from "@/server/modules/catalog/catalog";
import { seedColecaoOrigem } from "@/server/modules/catalog/seed-origem";
import { connectMelhorEnvio } from "@/server/modules/integrations/melhorenvio";
import { getCompany, listCompanies } from "@/server/modules/organizations/organizations";
import { financeOverview } from "@/server/modules/finance/finance";
import { buyBatch, labelBatch, quoteBatch, buyLabel, cancelLabel, labelDraft, printLabels, quoteLabel, saveLabelSettings, syncLabelStatuses } from "@/server/modules/sales/labels";
import { moveStock } from "@/server/modules/inventory/inventory";
import { pickOrders } from "@/server/modules/sales/dispatch";
import { mailOutbox } from "@/server/modules/identity/mailer";
import { createLot, createOrder, getOrder, markPaid } from "@/server/modules/sales/orders";
import { adminSql, makeOrg, resetDb } from "../helpers";

beforeAll(() => {
  process.env.MELHORENVIO_CLIENT_ID = "12345";
  process.env.MELHORENVIO_CLIENT_SECRET = "segredo-de-teste";
  delete process.env.MELHORENVIO_ENV;
});
beforeEach(resetDb);

type Call = { url: string; method: string; body: Record<string, unknown> | null };
function fakeMe(opts: { balanceOk?: boolean; meStatus?: () => string; onlyJadlog?: boolean } = {}) {
  const calls: Call[] = [];
  const f = (async (u: string | URL | Request, init?: RequestInit) => {
    const url = String(u);
    calls.push({ url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null });
    const ok = (b: unknown) => new Response(JSON.stringify(b), { status: 200 });
    if (url.endsWith("/oauth/token")) return ok({ expires_in: 2592000, access_token: "acesso", refresh_token: "renova" });
    if (url.endsWith("/api/v2/me")) return ok({ firstname: "Daniel", email: "d@exemplo.com" });
    if (url.endsWith("/api/v2/me/companies")) return ok({ data: [] });
    if (url.endsWith("/shipment/calculate") && opts.onlyJadlog) {
      const b = init?.body ? JSON.parse(String(init.body)) : {};
      return ok(b.services === "1,2,17" ? [
        { id: 1, name: "PAC", price: "22.10", delivery_time: 7, company: { name: "Correios" } },
        { id: 17, name: "Mini Envios", error: "Dimensões acima do permitido.", company: { name: "Correios" } },
      ] : [{ id: 3, name: ".Package", price: "36.56", delivery_time: 10, company: { name: "Jadlog" } }]);
    }
    if (url.endsWith("/shipment/calculate")) return ok([
      { id: 2, name: "SEDEX", price: "31.90", delivery_time: 2, company: { name: "Correios" } },
      { id: 1, name: "PAC", price: "19.40", delivery_time: 6, company: { name: "Correios" } },
      { id: 3, name: ".Package", error: "Serviço indisponível para o trecho.", company: { name: "Jadlog" } },
    ]);
    if (url.endsWith("/api/v2/me/cart")) return ok({ id: "me-ord-1", protocol: "ORD-2026", price: 19.4, delivery_max: 6 });
    if (url.endsWith("/shipment/checkout")) return opts.balanceOk === false ? new Response(JSON.stringify({ message: "Saldo insuficiente" }), { status: 422 }) : ok({ purchase: { id: "p1" } });
    if (url.includes("/api/v2/me/cart/")) return ok({});
    if (url.endsWith("/shipment/generate")) return ok({ "me-ord-1": { status: true } });
    if (url.endsWith("/api/v2/me/orders/me-ord-1")) return ok({ id: "me-ord-1", tracking: "AA123456789BR", status: opts.meStatus?.() ?? "released" });
    if (url.endsWith("/shipment/print")) return ok({ url: "https://melhorenvio.com.br/imprimir/abc" });
    if (url.endsWith("/shipment/cancel")) return ok({ "me-ord-1": { canceled: true } });
    return new Response("{}", { status: 404 });
  }) as typeof fetch;
  return { f, calls };
}

const sender = { name: "Guardiões da Palavra", document: "11.222.333/0001-81", phone: "(47) 98484-9930", email: "loja@exemplo.com",
  cep: "89266-464", logradouro: "Rua Exemplo", numero: "172", bairro: "Centro", cidade: "Jaraguá do Sul", uf: "SC" };
const recipient = { customerName: "Maria Cliente", customerDoc: "529.982.247-25", customerPhone: "47999990000", cep: "89200-000",
  logradouro: "Rua A", numero: "10", bairro: "Centro", cidade: "Joinville", uf: "SC" };

async function setup(withStock = false) {
  const o = await makeOrg("Guardiões");
  await seedColecaoOrigem(o.actor);
  const [company] = await listCompanies(o.actor);
  const unit = (await getCompany(o.actor, company.id)).units[0].id;
  const all = await listItems(o.actor);
  const id = (sku: string) => all.find((r) => r.item.sku === sku)!.item.id;
  const lot = (await createLot(o.actor, { name: "Lote Fundador", capacity: 10, shipsOn: "2026-12-05" }))!.id;
  if (withStock) {
    await moveStock(o.actor, { itemId: id("PACOTE-ORIGEM"), unitId: unit, kind: "entrada", qty: "4", unitCost: "7.29", reason: "teste" });
    await moveStock(o.actor, { itemId: id("ENVELOPE-ENVIO"), unitId: unit, kind: "entrada", qty: "10", unitCost: "1", reason: "teste" });
  }
  const r = (await createOrder(o.actor, { customerName: "Maria", customerEmail: "maria@exemplo.com", shippingAddress: { cidade: "Joinville", uf: "SC", cep: "89200000" },
    kind: "pre_venda", lotId: lot, unitId: unit, lines: [{ itemId: id("KIT-1"), qty: 3 }] }))!;
  await markPaid(o.actor, r.id, { paymentMethod: "pix" });
  return { ...o, orderId: r.id };
}

describe("etiquetas pelo Melhor Envio", () => {
  it("sugere a embalagem pelos pacotes, cota, grava o destinatário, compra, imprime e cancela", async () => {
    const o = await setup();
    const me = fakeMe();
    await connectMelhorEnvio(o.actor, "codigo-autorizacao-xyz", me.f);

    let d = await labelDraft(o.actor, o.orderId);
    expect(d.packs).toBe(3);
    expect(d.suggested?.name).toBe("3 pacotes");
    expect(d.senderOk).toBe(false);
    await expect(quoteLabel(o.actor, { orderId: o.orderId, recipient, pkg: { width: 14, length: 19, height: 5, weightG: 80 } }, me.f)).rejects.toThrow(/remetente/);

    await saveLabelSettings(o.actor, { sender, boxes: [{ name: "1 pacote", maxPacks: 1, width: 12, length: 16, height: 5, weightG: 40 },
      { name: "6 pacotes", maxPacks: 6, width: 18, length: 25, height: 5, weightG: 130 }] });
    d = await labelDraft(o.actor, o.orderId);
    expect(d.suggested?.name).toBe("6 pacotes");   // 3 pacotes cabem na de 6

    await expect(quoteLabel(o.actor, { orderId: o.orderId, recipient: { ...recipient, customerDoc: "111.111.111-11" }, pkg: { width: 18, length: 25, height: 5, weightG: 130 } }, me.f))
      .rejects.toMatchObject({ fields: { "recipient.customerDoc": expect.any(String) } });
    const quotes = await quoteLabel(o.actor, { orderId: o.orderId, recipient, pkg: { width: 18, length: 25, height: 5, weightG: 130 } }, me.f);
    expect(quotes.map((q) => [q.service, q.price, q.error === null])).toEqual([["PAC", 19.4, true], ["SEDEX", 31.9, true], [".Package", 0, false]]);
    expect(me.calls.filter((c) => c.url.endsWith("/shipment/calculate"))).toHaveLength(2);   // transportadoras com o valor declarado + Correios com seguro mínimo
    const [calcCarriers, calcCorreios] = me.calls.filter((c) => c.url.endsWith("/shipment/calculate"));
    expect(calcCorreios.body).toMatchObject({ from: { postal_code: "89266464" }, to: { postal_code: "89200000" }, package: { weight: 0.13 }, options: { insurance_value: 0 }, services: "1,2,17" });
    // Jadlog e afins: seguro = valor declarado dos produtos (senão o Melhor Envio recusa com 422)
    expect((calcCarriers.body as { options: { insurance_value: number } }).options.insurance_value).toBeGreaterThanOrEqual(1);
    // destinatário conferido ficou no pedido, com auditoria
    const ord = (await getOrder(o.actor, o.orderId)).order;
    expect(ord.customerDoc).toBe("52998224725");
    const log = await adminSql()`select data from erp.audit_log where action = 'order.recipient_updated'`;
    expect(Object.keys(log[0].data.mudancas)).toEqual(expect.arrayContaining(["nome", "documento", "endereco"]));

    const b = await buyLabel(o.actor, { orderId: o.orderId, serviceId: 1, carrier: "Correios", service: "PAC", price: 19.4, pkg: { width: 18, length: 25, height: 5, weightG: 130, box: "6 pacotes" } }, me.f);
    expect(b.shipment).toMatchObject({ externalId: "me-ord-1", service: "PAC", price: "19.40", tracking: "AA123456789BR", status: "gerada" });
    const cart = me.calls.find((c) => c.url.endsWith("/api/v2/me/cart"))!.body!;
    expect(cart).toMatchObject({ service: 1, from: { company_document: "11222333000181", postal_code: "89266464" }, to: { document: "52998224725", postal_code: "89200000" },
      volumes: [{ weight: 0.13 }], options: { insurance_value: 0, non_commercial: true } });
    expect((cart.products as unknown[]).length).toBeGreaterThan(0);
    expect((await getOrder(o.actor, o.orderId)).order.trackingCode).toBe("AA123456789BR");
    await expect(buyLabel(o.actor, { orderId: o.orderId, serviceId: 1, pkg: { width: 18, length: 25, height: 5, weightG: 130 } }, me.f)).rejects.toThrow(/já tem etiqueta/);

    // o frete real entra no Financeiro, pago pela carteira do Melhor Envio
    await financeOverview(o.actor);
    const fin = async () => adminSql()`select e.status, e.amount::text, e.category, a.name from erp.fin_entries e left join erp.fin_accounts a on a.id = e.account_id where e.shipment_id is not null`;
    expect(await fin()).toEqual([{ status: "liquidado", amount: "19.40", category: "Frete de entrega (etiquetas)", name: "Carteira Melhor Envio" }]);

    const p = await printLabels(o.actor, [o.orderId], me.f);
    expect(p.url).toContain("imprimir");
    expect(me.calls.find((c) => c.url.endsWith("/shipment/print"))!.body).toEqual({ mode: "public", orders: ["me-ord-1"] });

    await cancelLabel(o.actor, { orderId: o.orderId, reason: "endereço errado" }, me.f);
    d = await labelDraft(o.actor, o.orderId);
    expect(d.active).toBeNull();
    expect(d.history[0].status).toBe("cancelada");
    expect((await getOrder(o.actor, o.orderId)).order.trackingCode).toBeNull();
    await financeOverview(o.actor);
    expect((await fin()).map((r) => r.status)).toEqual(["cancelado"]);
  });

  it("conta que não devolve Correios: cota PAC/SEDEX/Mini Envios à parte e mostra junto (preço ou motivo)", async () => {
    const o = await setup();
    const me = fakeMe({ onlyJadlog: true });
    await connectMelhorEnvio(o.actor, "codigo-autorizacao-xyz", me.f);
    await saveLabelSettings(o.actor, { sender, boxes: [{ name: "6 pacotes", maxPacks: 6, width: 18, length: 25, height: 5, weightG: 130 }] });
    const quotes = await quoteLabel(o.actor, { orderId: o.orderId, recipient, pkg: { width: 18, length: 25, height: 5, weightG: 130 } }, me.f);
    expect(quotes.map((q) => [q.carrier, q.service, q.error])).toEqual([
      ["Correios", "PAC", null], ["Jadlog", ".Package", null], ["Correios", "Mini Envios", "Dimensões acima do permitido."]]);
  });

  it("sem saldo: tira do carrinho e não grava etiqueta", async () => {
    const o = await setup();
    const me = fakeMe({ balanceOk: false });
    await connectMelhorEnvio(o.actor, "codigo-autorizacao-xyz", me.f);
    await saveLabelSettings(o.actor, { sender, boxes: [{ name: "6 pacotes", maxPacks: 6, width: 18, length: 25, height: 5, weightG: 130 }] });
    await quoteLabel(o.actor, { orderId: o.orderId, recipient, pkg: { width: 18, length: 25, height: 5, weightG: 130 } }, me.f);
    await expect(buyLabel(o.actor, { orderId: o.orderId, serviceId: 1, pkg: { width: 18, length: 25, height: 5, weightG: 130 } }, me.f)).rejects.toThrow(/Saldo insuficiente/);
    expect(me.calls.some((c) => c.method === "DELETE" && c.url.includes("/api/v2/me/cart/me-ord-1"))).toBe(true);
    expect((await labelDraft(o.actor, o.orderId)).history).toHaveLength(0);
  });
});

describe("rastreio automático", () => {
  it("postada no Melhor Envio → pedido separado vira enviado (e o cliente recebe o e-mail); entregue → entregue", async () => {
    const o = await setup(true);
    let st = "released";
    const me = fakeMe({ meStatus: () => st });
    await connectMelhorEnvio(o.actor, "codigo-autorizacao-xyz", me.f);
    await saveLabelSettings(o.actor, { sender, boxes: [{ name: "6 pacotes", maxPacks: 6, width: 18, length: 25, height: 5, weightG: 130 }], notifyCustomer: true });
    await quoteLabel(o.actor, { orderId: o.orderId, recipient, pkg: { width: 18, length: 25, height: 5, weightG: 130 } }, me.f);
    await buyLabel(o.actor, { orderId: o.orderId, serviceId: 1, pkg: { width: 18, length: 25, height: 5, weightG: 130 } }, me.f);
    await pickOrders(o.actor, [o.orderId]);

    let r = await syncLabelStatuses(o.actor, me.f, { maxAgeMin: 0 });
    expect(r).toMatchObject({ checked: 1, shipped: [], delivered: [] });
    st = "posted";
    r = await syncLabelStatuses(o.actor, me.f, { maxAgeMin: 0 });
    expect(r.shipped).toHaveLength(1);
    const ord = (await getOrder(o.actor, o.orderId)).order;
    expect(ord.status).toBe("enviado");
    const mail = mailOutbox.last("maria@exemplo.com");
    expect(mail?.subject).toContain("foi enviado");
    expect(mail?.text).toContain("AA123456789BR");
    // não consulta de novo antes do prazo
    expect((await syncLabelStatuses(o.actor, me.f)).checked).toBe(0);
    st = "delivered";
    r = await syncLabelStatuses(o.actor, me.f, { maxAgeMin: 0 });
    expect(r.delivered).toHaveLength(1);
    expect((await getOrder(o.actor, o.orderId)).order.status).toBe("entregue");
  });

  it("etiqueta comprada e postada sem separar no sistema: separa sozinho e marca enviado", async () => {
    const o = await setup(true);
    const me = fakeMe({ meStatus: () => "posted" });
    await connectMelhorEnvio(o.actor, "codigo-autorizacao-xyz", me.f);
    await saveLabelSettings(o.actor, { sender, boxes: [{ name: "6 pacotes", maxPacks: 6, width: 18, length: 25, height: 5, weightG: 130 }] });
    await quoteLabel(o.actor, { orderId: o.orderId, recipient, pkg: { width: 18, length: 25, height: 5, weightG: 130 } }, me.f);
    await buyLabel(o.actor, { orderId: o.orderId, serviceId: 1, pkg: { width: 18, length: 25, height: 5, weightG: 130 } }, me.f);
    const r = await syncLabelStatuses(o.actor, me.f, { maxAgeMin: 0 });
    expect(r.shipped).toHaveLength(1);
    const { order, events } = await getOrder(o.actor, o.orderId);
    expect(order.status).toBe("enviado");
    expect(events.map((e) => e.e.toStatus)).toEqual(["aberto", "pago", "pronto", "enviado"]);
  });
});

describe("etiquetas em lote", () => {
  it("lista separados sem etiqueta, cota com a embalagem sugerida, compra e devolve um link para todas", async () => {
    const o = await setup(true);
    const me = fakeMe();
    await connectMelhorEnvio(o.actor, "codigo-autorizacao-xyz", me.f);
    await saveLabelSettings(o.actor, { sender, boxes: [{ name: "3 pacotes", maxPacks: 3, width: 14, length: 19, height: 5, weightG: 80 }] });
    await pickOrders(o.actor, [o.orderId]);
    let b = await labelBatch(o.actor);
    expect(b.rows[0]).toMatchObject({ packs: 3, box: { name: "3 pacotes" } });
    expect(b.rows[0].problem).toMatch(/CPF/);   // pedido sem CPF não entra no lote
    // completa o CPF (como faria a janela do pedido) e cota em lote
    await quoteLabel(o.actor, { orderId: o.orderId, recipient, pkg: { width: 14, length: 19, height: 5, weightG: 80 } }, me.f);
    b = await labelBatch(o.actor);
    expect(b.rows[0].problem).toBeNull();
    const q = await quoteBatch(o.actor, [o.orderId], me.f);
    expect(q[o.orderId].quotes[0]).toMatchObject({ service: "PAC", price: 19.4 });
    const r = await buyBatch(o.actor, [{ orderId: o.orderId, serviceId: 1, carrier: "Correios", service: "PAC", price: 19.4, pkg: q[o.orderId].pkg! }], me.f);
    expect(r).toMatchObject({ ok: [o.orderId], failed: [], url: expect.stringContaining("imprimir") });
    expect((await labelBatch(o.actor)).rows).toHaveLength(0);
  });
});
