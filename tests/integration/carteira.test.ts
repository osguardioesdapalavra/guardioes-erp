/** Plano Comercial 2027: metas por tipo de cliente, carteira ativa (60 dias) e a Carteira de lojistas. */
import { beforeEach, describe, expect, it } from "vitest";
import { listItems } from "@/server/modules/catalog/catalog";
import { seedColecaoOrigem } from "@/server/modules/catalog/seed-origem";
import { carteira } from "@/server/modules/commercial/carteira";
import { commercialMonth, saveGoal } from "@/server/modules/commercial/commercial";
import { createConsignment } from "@/server/modules/consignment/consignment";
import { createCustomer } from "@/server/modules/customers/customers";
import { moveStock } from "@/server/modules/inventory/inventory";
import { getCompany, listCompanies } from "@/server/modules/organizations/organizations";
import { createOrder, markPaid } from "@/server/modules/sales/orders";
import { addDays, todayIn } from "@/server/lib/dates";
import { adminSql, makeOrg, resetDb } from "../helpers";

beforeEach(resetDb);
const today = todayIn("America/Sao_Paulo");
const month = today.slice(0, 7);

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

describe("carteira de lojistas", () => {
  it("metas por tipo (lojista × consumidor) e carteira ativa de 60 dias; Carteira classifica e sugere a mensagem", async () => {
    const { actor, unit, id } = await setup();
    const base = { kind: "pronta_entrega" as const, unitId: unit };
    const loja = await createCustomer(actor, { person: "pj", name: "Color Brinquedos LTDA", tradeName: "Color Brinquedos", doc: "11222333000181", ieStatus: "isento",
      whatsapp: "(47) 99999-1234", contactName: "ANA PAULA", defaultModality: "faturada" });
    const velha = await createCustomer(actor, { person: "pj", name: "Papelaria Antiga", doc: "11444777000161", ieStatus: "isento", defaultModality: "faturada" });
    const nova = await createCustomer(actor, { person: "pj", name: "Livraria Nova", doc: "45997418000153", ieStatus: "isento", defaultModality: "consignacao" });

    // lojista: 2 caixas faturadas hoje
    await createOrder(actor, { ...base, modality: "faturada", channel: "revenda", customerId: loja.id, customerName: loja.name,
      paymentDueOn: addDays(today, 30), lines: [{ itemId: id("KIT-1"), qty: 30 }] });
    // lojista que comprou há 70 dias (fora da carteira ativa)
    const old = (await createOrder(actor, { ...base, modality: "faturada", channel: "revenda", customerId: velha.id, customerName: velha.name,
      paymentDueOn: addDays(today, 30), lines: [{ itemId: id("KIT-1"), qty: 30 }] }))!;
    await adminSql()`update erp.orders set created_at = ${`${addDays(today, -70)}T15:00:00Z`}::timestamptz where id = ${old.id}`;
    // consumidor do site: 3 pacotes
    const v = (await createOrder(actor, { ...base, channel: "site", externalRef: "S1", customerName: "Bia", lines: [{ itemId: id("KIT-3"), qty: 1 }] }))!;
    await markPaid(actor, v.id, { paymentMethod: "pix" });
    // consignado na loja nova (não é venda, mas a loja está ativa)
    await createConsignment(actor, { customerId: nova.id, fromUnitId: unit, lines: [{ itemId: id("KIT-1"), qty: 10 }], packPrice: "25,90" });

    await saveGoal(actor, null, { metric: "pacotes", scope: "tipo", scopeRef: "lojista", target: "500", fromMonth: month, toMonth: month });
    await saveGoal(actor, null, { metric: "pacotes", scope: "tipo", scopeRef: "consumidor", target: "150", fromMonth: month, toMonth: month });
    await saveGoal(actor, null, { metric: "clientes_novos", scope: "tipo", scopeRef: "lojista", target: "15", fromMonth: month, toMonth: month });
    await saveGoal(actor, null, { metric: "carteira_ativa", target: "14", fromMonth: month, toMonth: month });
    await expect(saveGoal(actor, null, { metric: "carteira_ativa", scope: "tipo", scopeRef: "consumidor", target: "5", fromMonth: month }))
      .rejects.toMatchObject({ code: "validation" });
    await expect(saveGoal(actor, null, { metric: "pacotes", scope: "tipo", scopeRef: "outro", target: "5", fromMonth: month }))
      .rejects.toMatchObject({ code: "validation" });

    const m = await commercialMonth(actor);
    const g = (metric: string, ref: string | null) => m.goals.find((x) => x.goal.metric === metric && (x.goal.scopeRef ?? null) === ref)!;
    expect(g("pacotes", "lojista")).toMatchObject({ done: 30, target: 500, label: "Pacotes vendidos · Lojistas" });
    expect(g("pacotes", "consumidor")).toMatchObject({ done: 3, target: 150 });
    expect(g("clientes_novos", "lojista").done).toBe(1);
    expect(g("carteira_ativa", null)).toMatchObject({ done: 1, target: 14, pace: null });

    const c = await carteira(actor);
    expect(c.summary).toMatchObject({ total: 3, active: 2, activeGoal: 14, recomprar: 0, perdido: 1, consignado: 1, novosMes: 1, novosGoal: 15 });
    const color = c.list.find((l) => l.id === loja.id)!;
    expect(color).toMatchObject({ name: "Color Brinquedos", level: "A", situation: "em_dia", phone: "47999991234", nextOn: addDays(today, 30) });
    expect(decodeURIComponent(color.wa!)).toContain("Oi, Ana! Aqui é o Daniel");
    expect(c.list.find((l) => l.id === velha.id)).toMatchObject({ situation: "perdido", active: false, wa: null });
    expect(c.list.find((l) => l.id === nova.id)).toMatchObject({ situation: "consignado", consign: 10, active: true });
  });
});
