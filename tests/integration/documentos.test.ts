/** Documentos do pedido (07/12): pedido de venda, termo, romaneios; link público com aceite; isolamento por organização. */
import { beforeEach, describe, expect, it } from "vitest";
import { listItems } from "@/server/modules/catalog/catalog";
import { seedColecaoOrigem } from "@/server/modules/catalog/seed-origem";
import { createConsignment, settleConsignment } from "@/server/modules/consignment/consignment";
import { createCustomer } from "@/server/modules/customers/customers";
import { moveStock } from "@/server/modules/inventory/inventory";
import { getCompany, listCompanies } from "@/server/modules/organizations/organizations";
import { cancelOrder, createOrder } from "@/server/modules/sales/orders";
import {
  acceptDocument, autoSendDocument, hasSentDocument, notifyCanceled, documentDefaults, mailHtml, documentForStaff, generateDocument, orderDocumentsList, publicDocument, sendDocument,
} from "@/server/modules/sales/documents";
import { mailOutbox } from "@/server/modules/identity/mailer";
import { addDays, todayIn } from "@/server/lib/dates";
import { adminSql, makeOrg, resetDb } from "../helpers";

beforeEach(resetDb);

async function setup() {
  const o = await makeOrg("Guardiões");
  await seedColecaoOrigem(o.actor);
  const [company] = await listCompanies(o.actor);
  const { units } = await getCompany(o.actor, company.id);
  const all = await listItems(o.actor);
  const id = (sku: string) => all.find((r) => r.item.sku === sku)!.item.id;
  await moveStock(o.actor, { itemId: id("PACOTE-ORIGEM"), unitId: units[0].id, kind: "entrada", qty: 200, reason: "teste" });
  return { ...o, unit: units[0].id, id };
}

describe("documentos do pedido", () => {
  it("pedido de venda: foto dos dados, link público, aceite único, gerar de novo substitui", async () => {
    const { actor, unit, id } = await setup();
    const posto = await createCustomer(actor, { person: "pj", name: "Posto Bom Jesus Ltda", tradeName: "Posto Centro", doc: "11222333000181",
      email: "compras@posto.com", ieStatus: "contribuinte", ie: "254123456", city: "Jaraguá do Sul", uf: "sc", paymentDays: 28 });
    const o = (await createOrder(actor, { modality: "faturada", kind: "pronta_entrega", unitId: unit, channel: "revenda", customerId: posto.id,
      customerName: "Posto Bom Jesus Ltda", lines: [{ itemId: id("KIT-1"), qty: 20 }], paymentDueOn: addDays(todayIn("America/Sao_Paulo"), 28) }))!;

    const def = await documentDefaults(actor, o.id);
    expect(def.payment).toContain("28 dias");
    await expect(generateDocument(actor, o.id, { kind: "termo" })).rejects.toMatchObject({ code: "validation" });
    const g = await generateDocument(actor, o.id, { kind: "pedido", terms: def });
    expect(g.url).toMatch(/\/d\/[A-Za-z0-9_-]{32}$/);

    // sem provedor de e-mail: devolve texto pronto (WhatsApp / e-mail próprio)
    const s = await sendDocument(actor, g.id, { to: "compras@posto.com" });
    expect(s.sent).toBe(false);
    expect(s.text).toContain(g.url);
    expect(mailOutbox.last("compras@posto.com")).toBeUndefined();

    // automático sem provedor de e-mail: não envia e não quebra
    expect(await autoSendDocument(actor, o.id, "pedido")).toBeNull();
    const pub = (await publicDocument(g.token))!;
    const html = mailHtml({ ...pub.data, customer: { ...pub.data.customer, name: "<b>Hack</b> & Co" } }, g.url);
    expect(html).toContain("Ver e confirmar o pedido");
    expect(html).toContain("&lt;b&gt;Hack&lt;/b&gt;");
    expect(html).toContain(g.url);
    expect(pub.data).toMatchObject({ kind: "pedido", title: "Pedido de venda", customer: { name: "Posto Bom Jesus Ltda", ie: "254123456" } });
    expect(pub.data.lines[0]).toMatchObject({ qty: 20 });
    expect(pub.data.terms.payment).toContain("28 dias");
    expect(await publicDocument("x".repeat(32))).toBeNull();
    expect(await publicDocument("../../etc")).toBeNull();

    await expect(acceptDocument(g.token, { name: "Jo", agree: true }, {})).rejects.toMatchObject({ code: "validation" });
    await acceptDocument(g.token, { name: "Maria Compradora", doc: "Compras", agree: true }, { ip: "200.1.2.3", userAgent: "teste" });
    await expect(acceptDocument(g.token, { name: "Outra Pessoa", agree: true }, {})).rejects.toMatchObject({ code: "invalid_state" });
    const staff = await documentForStaff(actor, g.id);
    expect(staff).toMatchObject({ acceptedName: "Maria Compradora", acceptedIp: "200.1.2.3" });
    expect((await orderDocumentsList(actor, o.id)).docs[0].viewedAt).not.toBeNull();

    const g2 = await generateDocument(actor, o.id, { kind: "pedido", terms: { ...def, notes: "Entregar pela manhã" } });
    const list = await orderDocumentsList(actor, o.id);
    expect(list.docs.map((d) => d.id)).toEqual([g2.id]);
    expect((await publicDocument(g.token))!.superseded).toBe(true);

    // cancelado: o link mostra o cancelamento e não aceita mais; aviso por e-mail sem provedor não quebra
    const g3 = await generateDocument(actor, o.id, { kind: "pedido", terms: def });
    expect(await hasSentDocument(actor, o.id)).toBe(false);
    await cancelOrder(actor, o.id, "cliente desistiu");
    expect(await notifyCanceled(actor, o.id, "Conforme combinado")).toBeNull();
    expect((await publicDocument(g3.token))!.canceledAt).not.toBeNull();
    await expect(acceptDocument(g3.token, { name: "Maria Compradora", agree: true }, {})).rejects.toMatchObject({ code: "invalid_state" });

    // outra organização não lê pelo painel; o link público só abre o próprio documento
    const x = await makeOrg("Outra");
    await expect(documentForStaff(x.actor, g2.id)).rejects.toMatchObject({ code: "not_found" });
    const audits = await adminSql()`select action from erp.audit_log where action like 'order.document.%' order by id`;
    expect(audits.map((r) => r.action)).toEqual(["order.document.generate", "order.document.accept", "order.document.generate", "order.document.generate"]);
  });

  it("consignado: termo, romaneio do que ficou no cliente e romaneio de acerto", async () => {
    const { actor, unit, id } = await setup();
    const loja = await createCustomer(actor, { person: "pj", name: "Livraria Shalom", doc: "11222333000181", ieStatus: "isento", city: "Joinville", uf: "sc" });
    const o = await createConsignment(actor, { customerId: loja.id, fromUnitId: unit, lines: [{ itemId: id("KIT-1"), qty: 30 }], packPrice: "29,90",
      suggestedPrice: "39,90", paymentDays: 7, settleRule: "mensal" });
    await expect(generateDocument(actor, o.id, { kind: "pedido" })).rejects.toMatchObject({ code: "validation" });
    await expect(generateDocument(actor, o.id, { kind: "acerto" })).rejects.toMatchObject({ code: "not_found" });
    const t = (await publicDocument((await generateDocument(actor, o.id, { kind: "termo" })).token))!;
    expect(t.data.consign).toMatchObject({ packPrice: "29.90", suggested: "39.90", paymentDays: 7, rule: "Fechamento mensal" });
    const r = (await publicDocument((await generateDocument(actor, o.id, { kind: "romaneio" })).token))!;
    expect(r.data.lines).toEqual([expect.objectContaining({ sku: "PACOTE-ORIGEM", qty: 30, total: "897.00" })]);
    expect(r.data.total).toBe("897.00");

    const all = await listItems(actor);
    const pac = all.find((x) => x.item.sku === "PACOTE-ORIGEM")!.item.id;
    await settleConsignment(actor, o.id, { settledOn: todayIn("America/Sao_Paulo"), homeUnitId: unit, lines: [{ itemId: pac, counted: 10, returned: 0, restock: 5 }] });
    const a = (await publicDocument((await generateDocument(actor, o.id, { kind: "acerto" })).token))!;
    expect(a.data.lines[0]).toMatchObject({ before: 30, counted: 10, sold: 20, restock: 5 });
    expect(a.data).toMatchObject({ total: "598.00", consign: { left: 15 } });
    expect(a.data.consign!.due).toBe(addDays(todayIn("America/Sao_Paulo"), 7));
  });
});
