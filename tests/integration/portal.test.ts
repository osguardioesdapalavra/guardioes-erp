/** Portal do Lojista (07/12): pré-cadastro, aprovação, senha, login, catálogo com preço do cliente, pedidos e confirmação. */
import { beforeEach, describe, expect, it } from "vitest";
import { listItems } from "@/server/modules/catalog/catalog";
import { seedColecaoOrigem } from "@/server/modules/catalog/seed-origem";
import { moveStock } from "@/server/modules/inventory/inventory";
import { getCompany, listCompanies } from "@/server/modules/organizations/organizations";
import { mailOutbox } from "@/server/modules/identity/mailer";
import { getOrder, markPaid } from "@/server/modules/sales/orders";
import { createCustomer } from "@/server/modules/customers/customers";
import {
  approveApplication, applicationDetail, brandName, confirmPortalRequest, customerPortal, invitePortalUser, listApplications, orgBySlug, portalAwaiting, portalCatalog,
  portalCreateOrder, portalForgot, portalLogin, portalLogout, portalMe, portalOrder, portalOrders, portalSetPassword, publicInfo, rejectApplication,
  registrationStatus, resolvePortalSession, saveCustomerPortal, setPortalUserStatus, submitApplication, portalWhatsapp,
} from "@/server/modules/portal/portal";
import { adminSql, CNPJ_OK, makeOrg, resetDb } from "../helpers";

beforeEach(() => { mailOutbox.clear(); return resetDb(); });

const META = { ip: "200.1.2.3", userAgent: "vitest" };
const APP = {
  cnpj: "11.222.333/0001-81", legalName: "Brinquedos Arca Ltda", tradeName: "Arca Brinquedos",
  address: { cep: "88300000", logradouro: "Rua A", numero: "10", complemento: "", bairro: "Centro", cidade: "Itajaí", uf: "SC" },
  segment: "Loja de brinquedos", stores: "2-5", contactName: "Marta Souza", whatsapp: "(47) 99999-1234", email: "Marta@Arca.com",
  ieStatus: "contribuinte", ie: "254000111", wants: ["pix", "faturado"], privacy: true,
};

async function setup() {
  const o = await makeOrg("Guardiões");
  await seedColecaoOrigem(o.actor);
  const [company] = await listCompanies(o.actor);
  const { units } = await getCompany(o.actor, company.id);
  const all = await listItems(o.actor);
  const id = (sku: string) => all.find((r) => r.item.sku === sku)!.item.id;
  await moveStock(o.actor, { itemId: id("PACOTE-ORIGEM"), unitId: units[0].id, kind: "entrada", qty: 300, reason: "teste" });
  const sql = adminSql();
  await sql`update erp.items set portal_visible = true, portal_blurb = 'Caixa com 3', suggested_retail = 59.90 where org_id = ${o.org.orgId} and sku in ('KIT-1','KIT-3')`;
  const [{ slug }] = await sql`select slug from erp.organizations where id = ${o.org.orgId}`;
  return { ...o, unit: units[0].id, id, slug: slug as string };
}

const linkToken = (to: string) => /#senha=([A-Za-z0-9_-]+)/.exec(mailOutbox.last(to)!.text)![1];

async function approved(o: Awaited<ReturnType<typeof setup>>, opts: { creditApproved?: boolean; consignApproved?: boolean } = {}) {
  expect(await submitApplication(o.org.orgId, APP, META)).toEqual({ status: "recebido" });
  const { rows } = await listApplications(o.actor);
  const r = await approveApplication(o.actor, rows[0].id, { minOrderPacks: 30, ...opts });
  const s = await portalSetPassword(o.org.orgId, { token: linkToken("marta@arca.com"), password: "senha-forte-1" }, META);
  const sess = (await resolvePortalSession(o.org.orgId, s.token))!;
  return { customerId: r.customerId, sess, token: s.token };
}

describe("portal do lojista", () => {
  it("pré-cadastro: valida, não duplica, avisa e aparece em Revendedores", async () => {
    const o = await setup();
    expect(await orgBySlug(o.slug)).toBe(o.org.orgId);
    expect(await orgBySlug("nao-existe")).toBeNull();
    const info = await publicInfo(o.org.orgId);
    expect(info.segments.length).toBeGreaterThan(10);

    await expect(submitApplication(o.org.orgId, { ...APP, cnpj: "11.222.333/0001-00" }, META)).rejects.toMatchObject({ code: "validation" });
    await expect(submitApplication(o.org.orgId, { ...APP, privacy: false }, META)).rejects.toMatchObject({ code: "validation" });
    await expect(submitApplication(o.org.orgId, { ...APP, website: "spam" }, META)).rejects.toMatchObject({ code: "validation" });
    expect(await submitApplication(o.org.orgId, APP, META)).toEqual({ status: "recebido" });
    expect(await submitApplication(o.org.orgId, APP, META)).toEqual({ status: "ja_recebido" });
    expect(mailOutbox.last("marta@arca.com")!.subject).toContain("Recebemos seu cadastro");

    const { rows, pending } = await listApplications(o.actor);
    expect(pending).toBe(1);
    expect(rows[0]).toMatchObject({ cnpj: CNPJ_OK, whatsapp: "47999991234", email: "marta@arca.com", status: "novo" });
    const det = await applicationDetail(o.actor, rows[0].id);
    expect(det.existing).toBeNull();
    expect(det.tables.some((t) => t.mode === "faixas")).toBe(true);

    // outra organização não vê o cadastro
    const other = await makeOrg("Outra");
    expect((await listApplications(other.actor)).rows).toHaveLength(0);
  });

  it("aprovação cria o cliente com tabela de revenda; senha pelo link; login, sessão e saída", async () => {
    const o = await setup();
    await submitApplication(o.org.orgId, APP, META);
    const { rows } = await listApplications(o.actor);
    const r = await approveApplication(o.actor, rows[0].id, { minOrderPacks: 30 });
    await expect(approveApplication(o.actor, rows[0].id, {})).rejects.toMatchObject({ code: "invalid_state" });
    const mail = mailOutbox.last("marta@arca.com")!;
    expect(mail.subject).toBe("🎉 Parabéns! Sua loja foi aprovada");
    expect(mail.html).toContain("Parabéns, sua loja agora é Guardiã!");
    expect(mail.html).not.toContain("LTDA</b>");
    expect(brandName({ name: "Guardiões da Palavra LTDA" })).toBe("Guardiões da Palavra");
    expect(brandName({ name: "X Comércio Ltda - ME" })).toBe("X Comércio");
    expect(mail.text).toContain("Pix");
    expect(mail.text).not.toContain("Faturado");

    const sql = adminSql();
    const [c] = await sql`select c.*, t.mode from erp.customers c join erp.price_tables t on t.id = c.price_table_id where c.id = ${r.customerId}`;
    expect(c).toMatchObject({ doc: CNPJ_OK, portal_enabled: true, credit_approved: false, min_order_packs: 30, mode: "faixas", origin_channel: "portal" });

    // sem senha ainda: não entra
    await expect(portalLogin(o.org.orgId, { email: "marta@arca.com", password: "qualquer-coisa" }, META)).rejects.toMatchObject({ code: "unauthenticated" });
    const token = linkToken("marta@arca.com");
    await expect(portalSetPassword(o.org.orgId, { token, password: "curta" }, META)).rejects.toMatchObject({ code: "validation" });
    const s1 = await portalSetPassword(o.org.orgId, { token, password: "senha-forte-1" }, META);
    await expect(portalSetPassword(o.org.orgId, { token, password: "senha-forte-2" }, META)).rejects.toMatchObject({ code: "validation" });   // link de uso único
    expect(await resolvePortalSession(o.org.orgId, s1.token)).toMatchObject({ customerId: r.customerId, email: "marta@arca.com" });

    const s2 = await portalLogin(o.org.orgId, { email: " MARTA@arca.com ", password: "senha-forte-1" }, META);
    expect((await portalLogin(o.org.orgId, { email: "11.222.333/0001-81", password: "senha-forte-1" }, META)).token).toBeTruthy();   // entra pelo CNPJ
    await expect(portalLogin(o.org.orgId, { email: "marta@arca.com", password: "errada-123" }, META)).rejects.toMatchObject({ code: "unauthenticated" });
    await portalLogout(o.org.orgId, s2.token);
    expect(await resolvePortalSession(o.org.orgId, s2.token)).toBeNull();
    // sessão de uma organização não vale em outra
    const other = await makeOrg("Outra");
    expect(await resolvePortalSession(other.org.orgId, s1.token)).toBeNull();

    // esqueci a senha: e-mail com link novo; e-mail desconhecido responde igual
    mailOutbox.clear();
    expect(await portalForgot(o.org.orgId, { email: "marta@arca.com" }, META)).toEqual({ ok: true });
    expect(await portalForgot(o.org.orgId, { email: "ninguem@x.com" }, META)).toEqual({ ok: true });
    expect(mailOutbox.all()).toHaveLength(1);
    await portalSetPassword(o.org.orgId, { token: linkToken("marta@arca.com"), password: "senha-nova-22" }, META);
    expect(await resolvePortalSession(o.org.orgId, s1.token)).toBeNull();   // trocar a senha derruba as sessões

    // bloquear acesso / desligar o portal derruba a sessão
    const s3 = await portalLogin(o.org.orgId, { email: "marta@arca.com", password: "senha-nova-22" }, META);
    const { users } = await customerPortal(o.actor, r.customerId);
    expect(users[0]).toMatchObject({ email: "marta@arca.com", hasPassword: true });
    await setPortalUserStatus(o.actor, users[0].id, "bloqueado");
    expect(await resolvePortalSession(o.org.orgId, s3.token)).toBeNull();
    await expect(portalLogin(o.org.orgId, { email: "marta@arca.com", password: "senha-nova-22" }, META)).rejects.toMatchObject({ code: "forbidden" });
    await setPortalUserStatus(o.actor, users[0].id, "ativo");
    const s4 = await portalLogin(o.org.orgId, { email: "marta@arca.com", password: "senha-nova-22" }, META);
    await saveCustomerPortal(o.actor, r.customerId, { portalEnabled: false, creditApproved: false, consignApproved: false, minOrderPacks: 30 });
    expect(await resolvePortalSession(o.org.orgId, s4.token)).toBeNull();
    const [log] = await sql`select count(*)::int as n from erp.audit_log where action like 'portal.%' or action = 'customer.portal_updated'`;
    expect(log.n).toBeGreaterThanOrEqual(5);
  });

  it("recusa avisa o lojista; convite extra pelo cadastro do cliente", async () => {
    const o = await setup();
    await submitApplication(o.org.orgId, APP, META);
    const { rows } = await listApplications(o.actor);
    await rejectApplication(o.actor, rows[0].id, { note: "fora da região", message: "Por enquanto só atendemos SC." });
    expect(mailOutbox.last("marta@arca.com")!.text).toContain("Por enquanto só atendemos SC.");
    expect((await listApplications(o.actor, "recusado")).rows).toHaveLength(1);
    // um CNPJ entra uma vez só: recusado não cadastra de novo
    expect(await submitApplication(o.org.orgId, APP, META)).toEqual({ status: "ja_cadastrado" });
    expect(await registrationStatus(o.org.orgId, "11.222.333/0001-81")).toEqual({ status: "ja_cadastrado" });
    expect(await registrationStatus(o.org.orgId, "11444777000161")).toEqual({ status: "livre" });
    // cliente que já existe no ERP também não
    await adminSql()`update erp.reseller_applications set status = 'novo' where cnpj = ${CNPJ_OK}`;
    expect((await registrationStatus(o.org.orgId, CNPJ_OK)).status).toBe("ja_recebido");

    const { customerId } = await approveApplication(o.actor, (await listApplications(o.actor)).rows[0].id, {});
    const inv = await invitePortalUser(o.actor, customerId, { name: "João Compras", email: "joao@arca.com" });
    expect(inv.link).toContain("#senha=");
    expect(mailOutbox.last("joao@arca.com")).toBeTruthy();
    expect(await submitApplication(o.org.orgId, APP, META)).toEqual({ status: "ja_tem_acesso" });
  });

  it("catálogo com faixas do cliente; pedido mínimo; Pix sempre; faturado só com crédito liberado", async () => {
    const o = await setup();
    const { sess, customerId } = await approved(o);
    const me = await portalMe(sess);
    expect(me.terms).toMatchObject({ pix: true, faturado: false, consignado: false, minOrderPacks: 30 });
    const cat = await portalCatalog(sess);
    expect(cat.items.map((i) => i.sku).sort()).toEqual(["KIT-1", "KIT-3"]);
    expect(cat.items.find((i) => i.sku === "KIT-3")).toMatchObject({ packs: 3, blurb: "Caixa com 3", suggestedRetail: "59.90" });
    expect(cat.table?.mode).toBe("faixas");

    await expect(portalCreateOrder(sess, { modality: "pix", lines: [{ itemId: o.id("KIT-3"), qty: 5 }] })).rejects.toMatchObject({ code: "validation" });   // 15 < 30
    await expect(portalCreateOrder(sess, { modality: "faturado", lines: [{ itemId: o.id("KIT-3"), qty: 10 }] })).rejects.toMatchObject({ code: "forbidden" });
    await expect(portalCreateOrder(sess, { modality: "pix", lines: [{ itemId: o.id("KIT-6"), qty: 10 }] })).rejects.toMatchObject({ code: "validation" });   // não visível

    const p = await portalCreateOrder(sess, { modality: "pix", lines: [{ itemId: o.id("KIT-3"), qty: 10 }] });   // 30 pacotinhos → faixa 25,90
    const ord = await portalOrder(sess, p.id);
    expect(ord).toMatchObject({ total: "777.00", stage: { key: "aguardando" }, modality: "venda" });
    expect(mailOutbox.last("marta@arca.com")!.subject).toContain(`Recebemos o pedido ${p.number}`);
    expect(await portalAwaiting(o.actor)).toBe(1);
    const [res] = await adminSql()`select count(*)::int as n from erp.stock_reservations where ref_id = ${p.id}`;
    expect(res.n).toBe(0);   // aguardando: não separa estoque

    // confirma → Pix com chave; pago → segue o fluxo normal
    await adminSql()`update erp.companies set pix_key = 'pix@guardioes.com' where org_id = ${o.org.orgId}`;
    await confirmPortalRequest(o.actor, p.id);
    expect(mailOutbox.last("marta@arca.com")!.text).toContain("pix@guardioes.com");
    expect((await portalOrder(sess, p.id)).stage.key).toBe("pix");
    await expect(confirmPortalRequest(o.actor, p.id)).rejects.toMatchObject({ code: "invalid_state" });
    await markPaid(o.actor, p.id, { paymentMethod: "pix" });
    expect((await portalOrders(sess))[0].stage.key).toBe("confirmado");

    // libera faturado → pedido faturado confirmado vira "pago" (Confirmado), sem vencimento até faturar
    await saveCustomerPortal(o.actor, customerId, { portalEnabled: true, creditApproved: true, consignApproved: false, minOrderPacks: 30 });
    expect((await portalMe(sess)).terms.faturado).toBe(true);
    const f = await portalCreateOrder(sess, { modality: "faturado", lines: [{ itemId: o.id("KIT-1"), qty: 60 }] });   // 60 → 23,90
    expect((await portalOrder(sess, f.id)).total).toBe("1434.00");
    await confirmPortalRequest(o.actor, f.id);
    const g = await getOrder(o.actor, f.id);
    expect(g!.order).toMatchObject({ status: "pago", modality: "faturada", channel: "portal", paymentDueOn: null });

    // 105 pacotinhos (7 caixas de 15) → R$ 19,90 cada = R$ 2.089,50
    const big = await portalCreateOrder(sess, { modality: "pix", lines: [{ itemId: o.id("KIT-3"), qty: 35 }] });
    expect((await portalOrder(sess, big.id)).total).toBe("2089.50");

    // pedido de outro cliente não aparece
    await expect(portalOrder(sess, "00000000-0000-0000-0000-000000000000")).rejects.toMatchObject({ code: "not_found" });
  });

  it("consignado liberado: pedido do portal vira remessa", async () => {
    const o = await setup();
    const { sess, customerId } = await approved(o);
    await adminSql()`update erp.customers set consign_price = 22.00 where id = ${customerId}`;
    await expect(portalCreateOrder(sess, { modality: "consignado", lines: [{ itemId: o.id("KIT-1"), qty: 30 }] })).rejects.toMatchObject({ code: "forbidden" });
    await saveCustomerPortal(o.actor, customerId, { portalEnabled: true, creditApproved: false, consignApproved: true, minOrderPacks: 30 });
    const p = await portalCreateOrder(sess, { modality: "consignado", lines: [{ itemId: o.id("KIT-1"), qty: 30 }] });
    expect((await portalOrder(sess, p.id)).total).toBe("660.00");
    await expect(confirmPortalRequest(o.actor, p.id)).rejects.toMatchObject({ code: "validation" });   // falta a unidade
    const { remessaId } = await confirmPortalRequest(o.actor, p.id, { fromUnitId: o.unit });
    expect(remessaId).toBeTruthy();
    const list = await portalOrders(sess);
    expect(list.find((x) => x.id === p.id)!.stage.key).toBe("convertido");
    expect(list.find((x) => x.id === remessaId)!.stage.key).toBe("enviado");
  });

  it("cadastro direto no ERP: ligar o portal envia o acesso por e-mail; WhatsApp com mensagem pronta", async () => {
    const o = await setup();
    const c = await createCustomer(o.actor, { person: "pj", name: "Livraria Shalom Ltda", tradeName: "Livraria Shalom", doc: "11444777000161",
      email: "Compras@Shalom.com", contactName: "Rute Lima", whatsapp: "(47) 98888-7777" });
    const r = await saveCustomerPortal(o.actor, c.id, { portalEnabled: true, creditApproved: false, consignApproved: false, minOrderPacks: 30 });
    expect(r.invited).toBe("compras@shalom.com");
    const mail = mailOutbox.last("compras@shalom.com")!;
    expect(mail.subject).toContain("Parabéns");
    // salvar de novo não manda outro e-mail
    mailOutbox.clear();
    expect((await saveCustomerPortal(o.actor, c.id, { portalEnabled: true, creditApproved: true, consignApproved: false, minOrderPacks: 30 })).invited).toBeNull();
    expect(mailOutbox.all()).toHaveLength(0);

    const { users } = await customerPortal(o.actor, c.id);
    const w = await portalWhatsapp(o.actor, c.id, users[0].id);
    expect(w.phone).toBe("5547988887777");
    expect(w.text).toContain("Livraria Shalom");
    const tok = /#senha=([A-Za-z0-9_-]+)/.exec(w.text)![1];
    // o link do e-mail e o do WhatsApp valem os dois; criar a senha por um usa os dois
    const emailTok = /#senha=([A-Za-z0-9_-]+)/.exec(mail.text)![1];
    await portalSetPassword(o.org.orgId, { token: tok, password: "senha-forte-9" }, META);
    await expect(portalSetPassword(o.org.orgId, { token: emailTok, password: "senha-forte-8" }, META)).rejects.toMatchObject({ code: "validation" });
    // com senha: a mensagem só explica como entrar
    const w2 = await portalWhatsapp(o.actor, c.id, users[0].id);
    expect(w2.text).not.toContain("#senha=");
    expect(w2.text).toContain("Esqueci a senha");
  });
});
