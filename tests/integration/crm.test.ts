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
