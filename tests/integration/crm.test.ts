/** CRM dentro do ERP: prospect, visita com contagem no balcão, tarefa, tela Hoje e ficha do ponto. */
import { beforeEach, describe, expect, it } from "vitest";
import { listItems } from "@/server/modules/catalog/catalog";
import { seedColecaoOrigem } from "@/server/modules/catalog/seed-origem";
import { createCustomer } from "@/server/modules/customers/customers";
import { crmPhoto, crmPoint, crmProspects, crmToday, createProspect, createTask, registerVisit, setStage, setTaskStatus } from "@/server/modules/crm/crm";
import { moveStock } from "@/server/modules/inventory/inventory";
import { getCompany, listCompanies } from "@/server/modules/organizations/organizations";
import { createOrder } from "@/server/modules/sales/orders";
import { addDays, todayIn } from "@/server/lib/dates";
import { adminSql, makeOrg, resetDb } from "../helpers";

beforeEach(resetDb);
const today = todayIn("America/Sao_Paulo");
// JPEG mínimo válido (cabeçalho FF D8 FF)
const JPG = Buffer.from("ffd8ffe000104a46494600010100000100010000ffd9", "hex");

async function setup() {
  const o = await makeOrg("Guardiões");
  await seedColecaoOrigem(o.actor);
  const [company] = await listCompanies(o.actor);
  const { units } = await getCompany(o.actor, company.id);
  const all = await listItems(o.actor);
  const id = (sku: string) => all.find((r) => r.item.sku === sku)!.item.id;
  await moveStock(o.actor, { itemId: id("PACOTE-ORIGEM"), unitId: units[0].id, kind: "entrada", qty: 300, reason: "teste" });
  return { ...o, unit: units[0].id, id };
}
const at = async (orderId: string, day: string) =>
  adminSql()`update erp.orders set created_at = ${`${day}T15:00:00Z`}::timestamptz where id = ${orderId}`;

describe("CRM", () => {
  it("prospect: nasce como cliente com etapa, visita move para 'em contato', some da prospecção ao comprar", async () => {
    const { actor, unit, id } = await setup();
    const p = await createProspect(actor, { name: "Livraria Shalom", city: "Joinville", uf: "sc", segment: "Livraria / Livraria cristã", whatsapp: "(47) 98888-1111" });
    await expect(createProspect(actor, { name: "livraria shalom", city: "joinville" })).rejects.toMatchObject({ code: "conflict" });
    await expect(createProspect(actor, { name: "Loja X", whatsapp: "123" })).rejects.toMatchObject({ code: "validation" });
    let pr = await crmProspects(actor);
    expect(pr.list.map((x) => [x.name, x.crmStage, x.uf])).toEqual([["Livraria Shalom", "lista", "SC"]]);
    expect(pr.list[0].wa).toContain("api.whatsapp.com");

    await registerVisit(actor, { customerId: p.id, result: "vai_pedir", note: "Gostou, quer amostra", nextInDays: "3", closeOpen: true });
    pr = await crmProspects(actor);
    expect([pr.list[0].crmStage, pr.list[0].contacts]).toEqual(["contato", 1]);
    await expect(setStage(actor, p.id, "perdido")).rejects.toMatchObject({ code: "validation" });
    await setStage(actor, p.id, "amostra");

    const h = await crmToday(actor);
    expect(h.upcoming.map((u) => [u.name, u.detail, u.due])).toEqual([["Livraria Shalom", "Fechar o pedido", addDays(today, 3)]]);

    // comprou: sai da prospecção
    await createOrder(actor, { kind: "pronta_entrega", unitId: unit, modality: "faturada", channel: "revenda", customerId: p.id, customerName: "Livraria Shalom",
      paymentDueOn: addDays(today, 30), lines: [{ itemId: id("KIT-1"), qty: 30 }] });
    expect((await crmProspects(actor)).list).toEqual([]);
  });

  it("Hoje: 2º pedido, reposição pelo giro contado no balcão, atrasou o ritmo e tarefa vencida; ficha com linha do tempo e foto", async () => {
    const { actor, unit, id } = await setup();
    const base = { kind: "pronta_entrega" as const, unitId: unit, modality: "faturada" as const, channel: "revenda" as const, paymentDueOn: addDays(today, 30) };
    const mk = (name: string, doc: string) => createCustomer(actor, { person: "pj", name, doc, ieStatus: "isento", defaultModality: "faturada", whatsapp: "(47) 99999-1234", city: "Blumenau" });
    const posto = await mk("Posto Cidade", "11222333000181");
    const loja = await mk("Color Brinquedos", "11444777000161");
    const igreja = await mk("Igreja Central", "45997418000153");

    // posto: 1 pedido há 20 dias → 2º pedido pendente
    await at((await createOrder(actor, { ...base, customerId: posto.id, customerName: posto.name, lines: [{ itemId: id("KIT-1"), qty: 30 }] }))!.id, addDays(today, -20));
    // loja: pedidos a cada 10 dias, último há 3 dias; contagens 15 → 5 em 7 dias (sem entrega no meio) → 10/semana, esvazia em ~3 dias
    await at((await createOrder(actor, { ...base, customerId: loja.id, customerName: loja.name, lines: [{ itemId: id("KIT-1"), qty: 30 }] }))!.id, addDays(today, -13));
    await at((await createOrder(actor, { ...base, customerId: loja.id, customerName: loja.name, lines: [{ itemId: id("KIT-1"), qty: 30 }] }))!.id, addDays(today, -23));
    await registerVisit(actor, { customerId: loja.id, result: "relacionamento", packsLeft: "15", closeOpen: false });
    await registerVisit(actor, { customerId: loja.id, result: "relacionamento", packsLeft: "5", closeOpen: false }, { name: "caixa.jpg", type: "image/jpeg", bytes: JPG });
    await adminSql()`update erp.crm_visits set happened_at = ${`${addDays(today, -9)}T15:00:00Z`}::timestamptz where packs_left = 15`;
    await adminSql()`update erp.crm_visits set happened_at = ${`${addDays(today, -2)}T15:00:00Z`}::timestamptz where packs_left = 5`;
    // igreja: compra a cada 15 dias, último há 40 → atrasou o ritmo
    await at((await createOrder(actor, { ...base, customerId: igreja.id, customerName: igreja.name, lines: [{ itemId: id("KIT-1"), qty: 30 }] }))!.id, addDays(today, -40));
    await at((await createOrder(actor, { ...base, customerId: igreja.id, customerName: igreja.name, lines: [{ itemId: id("KIT-1"), qty: 30 }] }))!.id, addDays(today, -55));
    // tarefa vencida no posto
    const t = await createTask(actor, { customerId: posto.id, title: "Levar material de divulgação", dueOn: addDays(today, -1) });

    const h = await crmToday(actor);
    const got = h.items.map((i) => [i.name, i.reason]);
    expect(got).toEqual([["Posto Cidade", "tarefa"], ["Color Brinquedos", "repor"], ["Posto Cidade", "segundo"], ["Igreja Central", "atrasado"]]);
    expect(h.items.find((i) => i.reason === "repor")!.detail).toContain("giro 10/semana");
    expect(h.summary).toMatchObject({ tarefa: 1, repor: 1, segundo: 1, atrasado: 1 });

    const f = await crmPoint(actor, loja.id);
    expect([f.g.perWeek, f.a.orders, f.isProspect]).toEqual([10, 2, false]);
    expect(f.timeline.filter((e) => e.kind === "pedido")).toHaveLength(2);
    const photo = f.timeline.find((e) => e.photoId)!.photoId!;
    expect((await crmPhoto(actor, photo)).mime).toBe("image/jpeg");

    // registrar visita no posto conclui a tarefa vencida e cria a próxima
    await registerVisit(actor, { customerId: posto.id, result: "pediu", nextInDays: "15", closeOpen: true });
    const fp = await crmPoint(actor, posto.id);
    expect(fp.openTasks.map((x) => [x.title, x.dueOn])).toEqual([["Conferir a entrega e a exposição", addDays(today, 15)]]);
    await expect(setTaskStatus(actor, t.id, "feita")).rejects.toMatchObject({ code: "not_found" });
    // contatado hoje: sai da lista (exceto tarefas)
    expect((await crmToday(actor)).items.map((i) => i.name)).not.toContain("Posto Cidade");
  });
});

describe("CRM · carteira do vendedor", () => {
  it("vendedor só vê e mexe na própria carteira, tira pedido como rascunho e não acessa o resto do ERP", async () => {
    const { actor, id } = await setup();
    const { listRoles, createInvitation, acceptInvitation } = await import("@/server/modules/access/team");
    const { saveSeller } = await import("@/server/modules/commercial/commercial");
    const { listOrders, orderFormOptions } = await import("@/server/modules/sales/orders");
    const { createVendorOrder, myOrders, mySales } = await import("@/server/modules/crm/crm");
    const role = (await listRoles(actor)).find((r) => r.key === "vendedor")!;
    expect(role.permissions).not.toContain("sales.read");
    const join = async (email: string) => {
      const { link } = await createInvitation(actor, { email, roleId: role.id });
      const r = await acceptInvitation(new URL(link).searchParams.get("token")!, { newAccount: { name: email, password: "Guardioes#2026" } }, {});
      return { userId: r.userId, orgId: actor.orgId };
    };
    const vend = await join("joao@t.com");
    const semVinculo = await join("maria@t.com");
    const s = await saveSeller(actor, null, { name: "João", kind: "externo", userId: vend.userId });
    await expect(saveSeller(actor, null, { name: "Outro", userId: vend.userId })).rejects.toMatchObject({ code: "conflict" });

    const mine = await createProspect(vend, { name: "Loja do João", city: "Itajaí" });          // nasce na carteira dele
    const other = await createProspect(actor, { name: "Loja da Empresa", city: "Itajaí" });
    expect((await crmProspects(vend)).list.map((x) => [x.name, x.sellerId])).toEqual([["Loja do João", s.id]]);
    expect((await crmProspects(actor)).list).toHaveLength(2);
    await expect(crmPoint(vend, other.id)).rejects.toMatchObject({ code: "not_found" });
    await expect(registerVisit(vend, { customerId: other.id, result: "ausente", closeOpen: true })).rejects.toMatchObject({ code: "not_found" });
    await expect(setStage(vend, other.id, "amostra")).rejects.toMatchObject({ code: "not_found" });
    await expect(createTask(vend, { customerId: other.id, title: "Ligar", dueOn: today })).rejects.toMatchObject({ code: "not_found" });
    await registerVisit(vend, { customerId: mine.id, result: "vai_pedir", nextInDays: "0", closeOpen: true });
    const hv = await crmToday(vend);
    expect([hv.restricted, hv.items.map((i) => i.name)]).toEqual([true, ["Loja do João"]]);

    // pedido do vendedor: só com tabela de preço, entra como rascunho (aberto) para o escritório
    await expect(createVendorOrder(vend, { customerId: mine.id, lines: [{ itemId: id("KIT-1"), qty: 2 }] })).rejects.toMatchObject({ code: "invalid_state" });
    await orderFormOptions(actor);
    await adminSql()`update erp.customers set price_table_id = (select id from erp.price_tables where org_id = ${actor.orgId} and is_default) where id in (${mine.id}, ${other.id})`;
    await expect(createVendorOrder(vend, { customerId: other.id, lines: [{ itemId: id("KIT-1"), qty: 1 }] })).rejects.toMatchObject({ code: "not_found" });
    const o = await createVendorOrder(vend, { customerId: mine.id, lines: [{ itemId: id("KIT-1"), qty: 2 }], notes: "entregar sexta" });
    const mo = await myOrders(vend);
    expect(mo.orders.map((x) => [x.id, x.status, x.statusLabel])).toEqual([[o.id, "aberto", "Aguardando o escritório"]]);
    const [row] = await adminSql()`select seller_id, modality::text, status::text, notes from erp.orders where id = ${o.id}`;
    expect([row.seller_id, row.modality, row.status]).toEqual([s.id, "faturada", "aberto"]);
    expect(row.notes).toContain("entregar sexta");

    // fora do CRM: nada
    await expect(listOrders(vend)).rejects.toMatchObject({ code: "forbidden" });
    const ms = await mySales(vend);
    expect(ms.restricted && !ms.noSeller && ms.pedidos).toBe(1);   // faturado conta desde o lançamento (como no Comercial); cancelado sai

    // login sem cadastro de vendedor: carteira vazia e não cadastra prospect
    const hs = await crmToday(semVinculo);
    expect([hs.noSeller, hs.items.length]).toEqual([true, 0]);
    await expect(createProspect(semVinculo, { name: "Loja Y" })).rejects.toMatchObject({ code: "forbidden" });
  });
});
