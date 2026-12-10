/** Recuperar vendas (09/12/2026): pedidos do site não pagos numa lista separada, sem tocar em pedidos/faturamento. */
import { beforeEach, describe, expect, it } from "vitest";
import { seedColecaoOrigem } from "@/server/modules/catalog/seed-origem";
import { createLot } from "@/server/modules/sales/orders";
import { importCheckouts, recoveryBadge, recoveryList, markRecoverySeen, recoveryWhatsapp, registerContact, retryLink } from "@/server/modules/sales/recovery";
import { importSiteOrders, type SiteOrder } from "@/server/modules/sales/site-import";
import { adminSql, makeOrg, resetDb } from "../helpers";

beforeEach(resetDb);

const H = 3600_000, D = 24 * H;
const NOW = Date.now() + 60_000;   // pagamento logo depois do contato registrado agora
const iso = (ms: number) => new Date(ms).toISOString();
const base = (id: string, over: Partial<SiteOrder> = {}): SiteOrder => ({
  id, kit: "k3", modo: "producao", status: "aguardando", mp_status: null, preco: 99.9, precoTabela: 99.9, freteTabela: 19.9, freteBase: 19.9, frete: 19.9, total: 119.8,
  cliente: { nome: "Ana Souza", email: "ana@x.com", whatsapp: "(47) 99999-0000", cpf: "52998224725" },
  endereco: { cep: "89250-000", rua: "Rua A", numero: "10", bairro: "Centro", cidade: "Jaraguá do Sul", uf: "SC" },
  criado: iso(NOW - H), ...over,
});
const paid = (o: SiteOrder, at: number): SiteOrder => ({ ...o, status: "pago", mp_status: "approved",
  pagamento: { id: 1, metodo: "pix", tipo: "bank_transfer", parcelas: 1, valor: o.total, liquido: o.total, data: iso(at) } });

async function setup() {
  const o = await makeOrg("Guardiões");
  await seedColecaoOrigem(o.actor);
  await createLot(o.actor, { name: "Lote Fundador", capacity: 50 });
  return o;
}
const states = async (orgId: string) => Object.fromEntries((await adminSql()`select external_ref, pay_state from erp.site_checkouts where org_id = ${orgId}`).map((r) => [r.external_ref, r.pay_state]));
const ordersCount = async (orgId: string) => Number((await adminSql()`select count(*)::int n from erp.orders where org_id = ${orgId}`)[0].n);

describe("Recuperar vendas", () => {
  it("classifica aguardando, abandonado e recusado; ignora testes, outro modo e os pedidos de teste do Daniel; não cria pedidos nem clientes", async () => {
    const o = await setup();
    const pedidos: SiteOrder[] = [
      base("GP-AGUARDA"),
      base("GP-ABANDONA", { criado: iso(NOW - 3 * D), cliente: { nome: "Bia", whatsapp: "47988880000" } }),
      base("GP-RECUSA", { mp_status: "rejected", cliente: { nome: "Caio", email: "caio@x.com" } }),
      base("GP-PIX", { mp_status: "pending", criado: iso(NOW - 5 * D), cliente: { nome: "Duda", email: "duda@x.com" } }),
      base("GP-TESTE", { teste: true }),
      base("GP-SANDBOX", { modo: "teste" }),
      base("GP-DANIEL1", { cliente: { nome: "Teste do Daniel", email: "d@x.com" } }),
      base("GP-DANIEL2", { cliente: { nome: "Daniel", email: "TESTE@osguardioesdapalavra.com.br" } }),
    ];
    const customersBefore = Number((await adminSql()`select count(*)::int n from erp.customers where org_id = ${o.org.orgId}`)[0].n);
    const r = await importCheckouts(o.actor, { modo: "producao", pedidos }, NOW);
    expect(r.created).toBe(4);
    expect(await states(o.org.orgId)).toEqual({ "GP-AGUARDA": "aguardando", "GP-ABANDONA": "abandonado", "GP-RECUSA": "recusado", "GP-PIX": "abandonado" });
    expect(await ordersCount(o.org.orgId)).toBe(0);
    expect(Number((await adminSql()`select count(*)::int n from erp.customers where org_id = ${o.org.orgId}`)[0].n)).toBe(customersBefore);
    // idempotente
    const again = await importCheckouts(o.actor, { modo: "producao", pedidos }, NOW);
    expect(again).toMatchObject({ created: 0, updated: 0 });
    // bolinha do menu: 4 novos; depois de abrir a tela, zero
    expect(await recoveryBadge(o.actor)).toBe(4);   // 4 pessoas diferentes
    await markRecoverySeen(o.actor);
    expect(await recoveryBadge(o.actor)).toBe(0);
  });

  it("duas tentativas e a segunda paga: a primeira vira Substituído; mesma pessoa com várias tentativas aparece uma vez só", async () => {
    const o = await setup();
    const t1 = base("GP-T1", { criado: iso(NOW - 2 * H) });
    const t2 = base("GP-T2", { criado: iso(NOW - 90 * 60_000), mp_status: "rejected" });
    let list = await (async () => { await importCheckouts(o.actor, { modo: "producao", pedidos: [t1, t2] }, NOW); return recoveryList(o.actor, "contatar"); })();
    expect(list.rows).toHaveLength(1);                    // uma linha por pessoa
    expect(list.rows[0]).toMatchObject({ externalRef: "GP-T2", extraTries: 1 });
    // a terceira tentativa é paga: o paid import cria o pedido; a recuperação liga e marca as anteriores
    const t3 = paid(base("GP-T3", { criado: iso(NOW - H) }), NOW - 50 * 60_000);
    await importSiteOrders(o.actor, { modo: "producao", pedidos: [t1, t2, t3], kits: { k3: { frete: 19.9 } } });
    const r = await importCheckouts(o.actor, { modo: "producao", pedidos: [t1, t2, t3] }, NOW);
    expect(r.replaced).toBe(2);
    expect(await states(o.org.orgId)).toEqual({ "GP-T1": "substituido", "GP-T2": "substituido", "GP-T3": "pago" });
    const [row] = await adminSql()`select replaced_by from erp.site_checkouts where external_ref = 'GP-T1'`;
    expect(row.replaced_by).toBe("GP-T3");
    expect((await adminSql()`select order_id from erp.site_checkouts where external_ref = 'GP-T3'`)[0].order_id).not.toBeNull();
    expect(await ordersCount(o.org.orgId)).toBe(1);
    expect((await recoveryList(o.actor, "contatar")).rows).toHaveLength(0);
    // pago a mais de 7 dias de distância não substitui
    const old = base("GP-VELHO", { criado: iso(NOW - 10 * D), cliente: { nome: "Ana", cpf: "52998224725" } });
    await importCheckouts(o.actor, { modo: "producao", pedidos: [t1, t2, t3, old] }, NOW);
    expect((await states(o.org.orgId))["GP-VELHO"]).toBe("abandonado");
  });

  it("não pago → contatado → pago = Recuperado, sem pedido duplicado; pago sem contato = Pago", async () => {
    const o = await setup();
    const a = base("GP-REC", { criado: iso(NOW - 3 * D) });
    const b = base("GP-SEMCONTATO", { criado: iso(NOW - 3 * D), cliente: { nome: "Bia", email: "bia@x.com", whatsapp: "47988880000" } });
    await importCheckouts(o.actor, { modo: "producao", pedidos: [a, b] }, NOW - D);
    const [ra] = await adminSql()`select id from erp.site_checkouts where external_ref = 'GP-REC'`;
    // WhatsApp: link do site com o kit (sem link do Mercado Pago)
    const w = await recoveryWhatsapp(o.actor, ra.id);
    expect(w.phone).toBe("5547999990000");
    expect(w.text).toContain("Oi, Ana!");
    expect(w.text).toContain("https://osguardioesdapalavra.com.br/#kits");
    expect(w.text).not.toMatch(/mercadopago/i);
    await registerContact(o.actor, ra.id, { result: "vai_pagar" });
    expect((await recoveryList(o.actor, "contatados")).rows.map((r) => r.externalRef)).toEqual(["GP-REC"]);

    const pa = paid(a, NOW), pb = paid(b, NOW);
    await importSiteOrders(o.actor, { modo: "producao", pedidos: [pa, pb], kits: { k3: { frete: 19.9 } } });
    const r = await importCheckouts(o.actor, { modo: "producao", pedidos: [pa, pb] }, NOW);
    expect(r.recovered).toBe(1);
    expect(await states(o.org.orgId)).toEqual({ "GP-REC": "recuperado", "GP-SEMCONTATO": "pago" });
    expect(await ordersCount(o.org.orgId)).toBe(2);       // os dois pagos uma vez cada, nada a mais
    await importSiteOrders(o.actor, { modo: "producao", pedidos: [pa, pb], kits: { k3: { frete: 19.9 } } });
    await importCheckouts(o.actor, { modo: "producao", pedidos: [pa, pb] }, NOW);
    expect(await ordersCount(o.org.orgId)).toBe(2);
    const l = await recoveryList(o.actor, "recuperados", new Date(NOW).toISOString().slice(0, 7));
    expect(l.summary).toMatchObject({ recoveredCount: 1, recoveredAmount: 119.8 });
  });

  it("pagamento que veio antes do contato não conta como recuperado", async () => {
    const o = await setup();
    const a = base("GP-ANTES", { criado: iso(NOW - 3 * D) });
    await importCheckouts(o.actor, { modo: "producao", pedidos: [a] }, NOW - 2 * D);
    const [ra] = await adminSql()`select id from erp.site_checkouts where external_ref = 'GP-ANTES'`;
    await registerContact(o.actor, ra.id, {});            // contato registrado agora (depois do pagamento abaixo)
    await importCheckouts(o.actor, { modo: "producao", pedidos: [paid(a, NOW - 2 * D)] }, NOW);
    expect((await states(o.org.orgId))["GP-ANTES"]).toBe("pago");
  });

  it("LGPD: 90 dias sem pagar apaga nome, CPF, endereço, telefone e e-mail, e não volta na próxima importação", async () => {
    const o = await setup();
    const a = base("GP-VELHO", { criado: iso(NOW - 91 * D) });
    const r = await importCheckouts(o.actor, { modo: "producao", pedidos: [a] }, NOW);
    expect(r.anonymized).toBe(1);
    await importCheckouts(o.actor, { modo: "producao", pedidos: [a] }, NOW);
    const [row] = await adminSql()`select customer_name, email, phone, doc, address, anonymized_at, kit, amount::text from erp.site_checkouts where external_ref = 'GP-VELHO'`;
    expect(row).toMatchObject({ customer_name: null, email: null, phone: null, doc: null, address: null, kit: "k3", amount: "119.80" });
    expect(row.anonymized_at).not.toBeNull();
  });

  it("WhatsApp de recuperação: texto do modelo, link do site com o cupom e 'Problema no pagamento' para recusado", async () => {
    const o = await setup();
    expect(retryLink("NATAL10")).toBe("https://osguardioesdapalavra.com.br/?cupom=NATAL10#kits");
    await importCheckouts(o.actor, { modo: "producao", pedidos: [
      base("GP-C", { criado: iso(NOW - 3 * D), cupom: { codigo: "natal10" }, cliente: { nome: "ANA SOUZA", whatsapp: "+55 (47) 99999-0000" } }),
      base("GP-R", { mp_status: "rejected", cliente: { nome: "caio", whatsapp: "47988887777" } }),
    ] }, NOW);
    const [c] = await adminSql()`select id from erp.site_checkouts where external_ref = 'GP-C'`;
    const w = await recoveryWhatsapp(o.actor, c.id);
    expect(w.text).toBe("Oi, Ana! Aqui é o Daniel, dos Guardiões da Palavra 😊\nPercebi que você começou um pedido (3 Blind Boxes), mas ele ficou aguardando pagamento. Ficou alguma dúvida? Se quiser, te ajudo a concluir por aqui.\nSe quiser fazer de novo, é por aqui: https://osguardioesdapalavra.com.br/?cupom=NATAL10#kits");
    expect(w.url.startsWith("https://api.whatsapp.com/send?phone=5547999990000&text=")).toBe(true);
    const [r] = await adminSql()`select id from erp.site_checkouts where external_ref = 'GP-R'`;
    expect((await recoveryWhatsapp(o.actor, r.id)).text).toMatch(/^Oi, Caio! Vi que o pagamento do seu pedido \*GP-R\* não foi aprovado/);
  });

});
