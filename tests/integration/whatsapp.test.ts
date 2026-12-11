/** Botão de WhatsApp do pedido (10/12/2026): mensagem da situação, menu, histórico e marketplace sem botão. */
import { beforeEach, describe, expect, it } from "vitest";
import { listItems } from "@/server/modules/catalog/catalog";
import { seedColecaoOrigem } from "@/server/modules/catalog/seed-origem";
import { moveStock } from "@/server/modules/inventory/inventory";
import { getCompany, listCompanies } from "@/server/modules/organizations/organizations";
import { advanceOrder, listOrders } from "@/server/modules/sales/orders";
import { importSiteOrders, type SiteOrder } from "@/server/modules/sales/site-import";
import { firstName, normalizePhone, whatsPlan } from "@/server/modules/sales/whatsapp";
import { lastWhatsapp, orderWhatsappSend } from "@/server/modules/sales/whatsapp-orders";
import { adminSql, makeOrg, resetDb } from "../helpers";

beforeEach(resetDb);

const pago = (id: string, nome: string, whatsapp: string, kit: "k1" | "k3" = "k3"): SiteOrder => ({ id, kit, modo: "producao", status: "pago", mp_status: "approved",
  preco: 99.9, precoTabela: 99.9, freteTabela: 19.9, freteBase: 19.9, frete: 19.9, total: 119.8, cliente: { nome, email: `${id}@x.com`, whatsapp },
  endereco: { cep: "89250-000", rua: "Rua A", numero: "10", bairro: "Centro", cidade: "Jaraguá do Sul", uf: "SC" },
  pagamento: { id: 1, metodo: "pix", tipo: "bank_transfer", parcelas: 1, valor: 119.8, liquido: 119.8, data: new Date().toISOString() }, criado: new Date().toISOString() });

describe("WhatsApp: regras", () => {
  it("telefone, nome e mensagens por situação", () => {
    expect(normalizePhone("+55 (47) 99999-0000")).toBe("47999990000");
    expect(normalizePhone("5547999990000")).toBe("47999990000");
    expect(normalizePhone("(47) 3370-1234")).toBe("4733701234");
    expect(normalizePhone("99999")).toBeNull();
    expect(firstName("FABIANE SILVA")).toBe("Fabiane");
    const p = (status: string, x: object = {}) => whatsPlan({ status, channel: "site", modality: "venda", customerName: "A", phone: "47999990000", ...x });
    expect(p("pago")).toMatchObject({ show: true, options: ["confirmado", "separado"] });
    expect(p("pronto")).toMatchObject({ options: ["separado", "confirmado"] });
    expect(p("em_producao")).toMatchObject({ options: ["separado", "confirmado"] });
    expect(p("enviado")).toMatchObject({ options: ["enviado", "chegou"] });
    expect(p("entregue")).toMatchObject({ options: ["chegou", "avaliacao", "recompra"] });
    expect(p("aberto")).toMatchObject({ options: ["nao_pagou"] });
    expect(p("cancelado")).toEqual({ show: false });
    expect(p("enviado", { refundedAt: new Date() })).toEqual({ show: false });
    expect(p("pago", { channel: "mercado_livre" })).toEqual({ show: false });
    expect(p("pago", { channel: "shopee" })).toEqual({ show: false });
    expect(p("pago", { modality: "consignacao" })).toMatchObject({ options: ["lojista_recebido"], lojista: true });
    expect(p("enviado", { reseller: true })).toMatchObject({ options: ["lojista_enviado", "lojista_chegou"] });
    expect(p("pago", { phone: "123" })).toMatchObject({ show: true, phone: null });
  });
});

describe("WhatsApp: 3 pedidos", () => {
  it("pago e enviado geram o link wa.me com a mensagem; Mercado Livre não tem botão; o envio fica no histórico", async () => {
    const o = await makeOrg("Guardiões");
    await seedColecaoOrigem(o.actor);
    const [company] = await listCompanies(o.actor);
    const unit = (await getCompany(o.actor, company.id)).units[0].id;
    const all = await listItems(o.actor);
    const id = (sku: string) => all.find((r) => r.item.sku === sku)!.item.id;
    await moveStock(o.actor, { itemId: id("PACOTE-ORIGEM"), unitId: unit, kind: "entrada", qty: "20", unitCost: "7.29", reason: "teste" });
    await moveStock(o.actor, { itemId: id("ENVELOPE-ENVIO"), unitId: unit, kind: "entrada", qty: "10", unitCost: "1", reason: "teste" });
    await importSiteOrders(o.actor, { modo: "producao", kits: { k3: { frete: 19.9 } }, pedidos: [
      pago("GP-YGQSU", "FABIANE SILVA", "(47) 99999-0000"), pago("GP-ENV01", "joão pedro", "5547988887777"), pago("GP-MELI1", "Carla", "47977776666"),
    ] });
    const rows = await listOrders(o.actor);
    const by = (ref: string) => rows.find((r) => r.order.externalRef === ref)!.order;
    await adminSql()`update erp.orders set channel = 'mercado_livre' where id = ${by("GP-MELI1").id}`;
    await advanceOrder(o.actor, by("GP-ENV01").id, "pronto");
    await advanceOrder(o.actor, by("GP-ENV01").id, "enviado", { trackingCode: "AB123456789BR" });

    const a = await orderWhatsappSend(o.actor, by("GP-YGQSU").id);
    console.log("PAGO →", a.url);
    expect(a.label).toBe("Pedido confirmado");
    expect(a.text).toBe("Oi, Fabiane! Aqui é o Daniel, dos Guardiões da Palavra 😊\nRecebemos o seu pedido *GP-YGQSU* (3 Blind Boxes · Combo Explorador) e ficamos muito felizes! 🙌\nEle será postado em até 3 dias úteis e eu te aviso em cada etapa.\nQue esses Guardiões levem boas conversas sobre a Palavra para a sua casa. Deus abençoe a sua família! 💛");
    expect(a.url.startsWith("https://api.whatsapp.com/send?phone=5547999990000&text=Oi%2C%20Fabiane!")).toBe(true);
    const sep = await orderWhatsappSend(o.actor, by("GP-YGQSU").id, "separado");
    expect(sep.label).toBe("Separado / em preparação");

    const b = await orderWhatsappSend(o.actor, by("GP-ENV01").id);
    console.log("ENVIADO →", b.url);
    expect(b.label).toBe("Enviado");
    expect(b.text).toContain("Boa notícia, João! 🚚");
    expect(b.text).toContain("Código de rastreio: *AB123456789BR*");
    expect(b.text).toContain("https://rastreamento.correios.com.br/app/index.php?objetos=AB123456789BR");
    expect(b.url.startsWith("https://api.whatsapp.com/send?phone=5547988887777&text=")).toBe(true);

    await expect(orderWhatsappSend(o.actor, by("GP-MELI1").id)).rejects.toThrow(/marketplace/);
    console.log("MERCADO LIVRE → sem botão");

    const last = await lastWhatsapp(o.actor, [by("GP-YGQSU").id, by("GP-MELI1").id]);
    expect(last.get(by("GP-YGQSU").id)!.note).toBe("WhatsApp: Separado / em preparação");
    expect(last.has(by("GP-MELI1").id)).toBe(false);
  });
});

describe("WhatsApp: link de rastreio pela transportadora", () => {
  it("Correios no site dos Correios; Jadlog no Melhor Rastreio", async () => {
    const { LINKS, renderMessage, TEMPLATES } = await import("@/server/modules/sales/whatsapp");
    expect(LINKS.rastreio("AB123456789BR", "Correios")).toBe("https://rastreamento.correios.com.br/app/index.php?objetos=AB123456789BR");
    expect(LINKS.rastreio("644421411", "Jadlog")).toBe("https://www.melhorrastreio.com.br/app/jadlog/644421411");
    expect(LINKS.rastreio("644421411")).toBe("https://www.melhorrastreio.com.br/app/jadlog/644421411");
    expect(LINKS.rastreio("AB123456789BR")).toContain("correios.com.br");
    expect(renderMessage(TEMPLATES.enviado.body, { customerName: "Mari Meireles", pedido: "GP-1", rastreio: "644421411", carrier: "Jadlog" }))
      .toContain("Acompanhe aqui: https://www.melhorrastreio.com.br/app/jadlog/644421411");
  });
});
