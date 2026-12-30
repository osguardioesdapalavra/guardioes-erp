/** Comercial (06/12): vendedores, carteira, metas configuráveis (versão por mês), venda confirmada e comissão. */
import { beforeEach, describe, expect, it } from "vitest";
import { listItems } from "@/server/modules/catalog/catalog";
import { seedColecaoOrigem } from "@/server/modules/catalog/seed-origem";
import {
  closeSellerCommissions, commercialMonth, commissionsOfMonth, dashboardGoal, endGoal, listGoals, listSellers, saveGoal, saveSeller,
} from "@/server/modules/commercial/commercial";
import { consignmentBoard, createConsignment, recordContact, openConsignments, settleConsignment } from "@/server/modules/consignment/consignment";
import { createCustomer } from "@/server/modules/customers/customers";
import { financeOverview } from "@/server/modules/finance/finance";
import { moveStock } from "@/server/modules/inventory/inventory";
import { getCompany, listCompanies } from "@/server/modules/organizations/organizations";
import { cancelOrder, createOrder, markPaid } from "@/server/modules/sales/orders";
import { addDays, todayIn } from "@/server/lib/dates";
import { monthResult } from "@/server/modules/insights/finance-insights";
import { parseMoney } from "@/server/lib/money";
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

describe("comercial", () => {
  it("venda confirmada conta (paga, faturada, acerto); cortesia, remessa, aberto e cancelado não; vendedor herdado do cliente", async () => {
    const { actor, unit, id } = await setup();
    const ana = await saveSeller(actor, null, { name: "Ana Externa", kind: "externo", commissionPct: "5" });
    await expect(saveSeller(actor, null, { name: "ana externa" })).rejects.toMatchObject({ code: "conflict" });
    const loja = await createCustomer(actor, { person: "pj", name: "Livraria Shalom", doc: "11222333000181", ieStatus: "isento", segment: "Livraria", sellerId: ana.id,
      defaultModality: "faturada" });
    const base = { kind: "pronta_entrega" as const, unitId: unit };
    // 1) venda paga, site, sem vendedor: 3 pacotes (KIT-3), R$ 119,70 sem frete
    const v1 = (await createOrder(actor, { ...base, channel: "site", externalRef: "S1", customerName: "Bia", shipping: "20", lines: [{ itemId: id("KIT-3"), qty: 1 }] }))!;
    await markPaid(actor, v1.id, { paymentMethod: "pix" });
    // 2) faturada da loja: vendedor vem da carteira
    const v2 = (await createOrder(actor, { ...base, modality: "faturada", channel: "revenda", customerId: loja.id, customerName: loja.name,
      paymentDueOn: addDays(today, 30), lines: [{ itemId: id("KIT-1"), qty: 30 }] }))!;
    expect(v2.sellerId).toBe(ana.id);
    // 3) não contam: aberto, cortesia, cancelado
    await createOrder(actor, { ...base, customerName: "Aberto", lines: [{ itemId: id("KIT-1"), qty: 1 }] });
    await createOrder(actor, { ...base, modality: "cortesia", courtesyReason: "brinde", customerName: "Pastor", lines: [{ itemId: id("KIT-1"), qty: 2 }] });
    const x = (await createOrder(actor, { ...base, customerName: "Cancela", lines: [{ itemId: id("KIT-1"), qty: 1 }] }))!;
    await markPaid(actor, x.id, { paymentMethod: "pix" });
    await cancelOrder(actor, x.id, "desistiu");
    // 4) consignação: remessa não conta; acerto com 4 vendidos conta para a vendedora
    const c = await createConsignment(actor, { customerId: loja.id, fromUnitId: unit, lines: [{ itemId: id("KIT-1"), qty: 10 }], packPrice: "28,00" });
    expect(c.sellerId).toBe(ana.id);
    // Painel: 10 pacotes na rua, R$ 280 se vender tudo; não entra na meta
    expect(await openConsignments(actor)).toMatchObject({ packs: 10, value: 28000n, list: [{ packs: 10, days: 0 }] });
    await settleConsignment(actor, c.id, { settledOn: today, homeUnitId: unit, lines: [{ itemId: id("PACOTE-ORIGEM"), counted: 6 }] });
    expect(await openConsignments(actor)).toMatchObject({ packs: 6, value: 16800n });          // vendeu 4: saem da rua e vão para a meta
    // painel dos consignados: 6 na loja, R$ 168; acerto de 4 a receber; sem contato ainda
    let board = await consignmentBoard(actor);
    expect(board).toMatchObject({ points: 1, packs: 6, value: 16800n, open: 11200n });
    expect(board.list[0]).toMatchObject({ customerId: loja.id, packs: 6, sold: 4, lastSettled: today, contact: null });
    await expect(recordContact(actor, { customerId: loja.id, kind: "visita", contactedOn: addDays(today, 1) })).rejects.toMatchObject({ code: "validation" });
    await recordContact(actor, { customerId: loja.id, kind: "visita", contactedOn: today, note: "pediu reposição de 20", nextOn: addDays(today, 15) });
    board = await consignmentBoard(actor);
    expect(board.list[0]).toMatchObject({ contact: { kind: "visita", on: today, note: "pediu reposição de 20", days: 0 }, nextContact: addDays(today, 15), contactDue: false });

    const m = await commercialMonth(actor);
    expect(m.totals).toMatchObject({ pacotes: 3 + 30 + 4, pedidos: 3, clientes: 2, novos: 2 });
    // saída de pacotes (não é venda): vendidos sem o acerto (já saíram na remessa) + consignado entregue + cortesia
    expect(m.outflow).toMatchObject({ vendidos: 33, vendidosTotal: 37, brindes: { pacotes: 2 }, consignado: { pacotes: 10, pedidos: 1 }, total: 45 });
    // Resultado do mês com o mesmo critério: a faturada não paga conta como vendida e aparece em "a receber"
    const { cur } = await monthResult(actor);
    expect(cur.orders).toBe(m.totals.pedidos);
    expect(cur.cash.due + cur.cash.unbilled).toBe(parseMoney(v2.total) + 11200n);   // faturada + acerto do consignado (4 vendidos)
    expect(cur.cash.late).toBe(0n);
    expect(m.totals.faturamento).toBe(11970n + 149700n + 11200n);
    const a = m.bySeller.find((s) => s.key === ana.id)!;
    expect(a).toMatchObject({ pacotes: 34, pedidos: 2, faturamento: 160900n, commission: 8045n });
    expect(m.bySeller.find((s) => s.key === "")!.pacotes).toBe(3);
    expect(m.byChannel.map((ch) => ch.key).sort()).toEqual(["ponto_venda", "revenda", "site"]);
    expect(m.bySegment.find((s) => s.key === "Livraria")!.pacotes).toBe(34);
    expect(m.points).toMatchObject({ total: 1, active: 1 });

    // Site · Embaixador separado do site
    const admin = adminSql();
    const [p] = await admin`insert into erp.partners (org_id, name) values (${v1.orgId}, 'Emb') returning id`;
    await admin`update erp.orders set partner_id = ${p.id} where id = ${v1.id}`;
    expect((await commercialMonth(actor)).byChannel.map((ch) => ch.key)).toContain("site_embaixador");
  });

  it("metas: empresa no painel, por vendedor/canal/segmento; mudar valor preserva o histórico; encerrar", async () => {
    const { actor, unit, id } = await setup();
    const joao = await saveSeller(actor, null, { name: "João Interno" });
    await expect(saveGoal(actor, null, { metric: "pacotes", scope: "vendedor", target: "100", fromMonth: month })).rejects.toMatchObject({ code: "validation" });
    await expect(saveGoal(actor, null, { metric: "pacotes", scope: "vendedor", scopeRef: joao.id, target: "100", fromMonth: month, onDashboard: true }))
      .rejects.toMatchObject({ code: "validation" });
    const g1 = await saveGoal(actor, null, { metric: "pacotes", target: "600", fromMonth: month, onDashboard: true });
    await saveGoal(actor, null, { metric: "faturamento", target: "25.000,00", fromMonth: month });
    await saveGoal(actor, null, { metric: "pedidos", scope: "vendedor", scopeRef: joao.id, target: "20", fromMonth: month });
    await saveGoal(actor, null, { metric: "pacotes", scope: "canal", scopeRef: "site", target: "300", fromMonth: month });
    const o = (await createOrder(actor, { kind: "pronta_entrega", unitId: unit, sellerId: joao.id, customerName: "Amigo", lines: [{ itemId: id("KIT-6"), qty: 2 }] }))!;
    await markPaid(actor, o.id, { paymentMethod: "dinheiro" });

    const m = await commercialMonth(actor);
    const dash = dashboardGoal(m.goals)!;
    expect(dash.goal.id).toBe(g1.id);
    expect(dash).toMatchObject({ target: 600, done: 12, pct: 2 });
    expect(dash.pace!.target).toBe(600);
    expect(m.goals.find((g) => g.goal.metric === "faturamento")).toMatchObject({ target: 2500000, money: true });
    expect(m.goals.find((g) => g.goal.scope === "vendedor")).toMatchObject({ done: 1, target: 20 });
    expect(m.goals.find((g) => g.goal.scope === "canal")!.done).toBe(0);

    // meta que começou num mês passado: mudar o valor encerra a antiga e cria a nova a partir deste mês
    const admin = adminSql();
    const past = addDays(`${month}-01`, -40).slice(0, 7);
    await admin`update erp.goals set from_month = ${`${past}-01`} where id = ${g1.id}`;
    const g2 = await saveGoal(actor, g1.id, { metric: "pacotes", target: "800", fromMonth: past, onDashboard: true });
    expect(g2.id).not.toBe(g1.id);
    const all = await listGoals(actor);
    expect(all.find((g) => g.id === g1.id)).toMatchObject({ target: "600.00", onDashboard: false });
    expect(all.find((g) => g.id === g1.id)!.toMonth! < `${month}-01`).toBe(true);
    expect(all.find((g) => g.id === g2.id)).toMatchObject({ target: "800.00", fromMonth: `${month}-01`, onDashboard: true });
    expect((await commercialMonth(actor, past)).goals.find((g) => g.goal.metric === "pacotes")!.target).toBe(600);
    // encerrar meta que começou este mês apaga
    await endGoal(actor, g2.id);
    expect((await listGoals(actor)).find((g) => g.id === g2.id)).toBeUndefined();
  });

  it("comissão: prévia, fechamento do mês vira conta a pagar no dia 10, sem duplicar", async () => {
    const { actor, unit, id } = await setup();
    const ana = await saveSeller(actor, null, { name: "Ana", commissionPct: "10", pixKey: "ana@pix" });
    await saveSeller(actor, null, { name: "Sem comissão" });
    const o = (await createOrder(actor, { kind: "pronta_entrega", unitId: unit, sellerId: ana.id, customerName: "Cliente", shipping: "15", lines: [{ itemId: id("KIT-1"), qty: 4 }] }))!;
    await markPaid(actor, o.id, { paymentMethod: "pix" });
    const prev = await commissionsOfMonth(actor, month);
    expect(prev.map((r) => [r.seller.name, r.base, r.amount])).toEqual([["Ana", 19960n, 1996n]]);
    await expect(closeSellerCommissions(actor, month)).rejects.toMatchObject({ code: "invalid_state" });
    // joga a venda para o mês passado e fecha
    const admin = adminSql();
    const last = addDays(`${month}-01`, -5);
    await admin`update erp.orders set paid_at = ${`${last}T15:00:00Z`}::timestamptz where id = ${o.id}`;
    const r = await closeSellerCommissions(actor);
    expect(r.closed).toEqual([{ seller: "Ana", amount: "19.96" }]);
    expect((await closeSellerCommissions(actor)).closed).toEqual([]);
    const [y, mo] = last.split("-").map(Number);
    const due = new Date(Date.UTC(y, mo, 10)).toISOString().slice(0, 10);
    const f = await financeOverview(actor, { view: "pagar" });
    expect(f.entries.filter((e) => e.e.category === "Comissões de vendedores").map((e) => [e.e.amount, e.e.dueOn, e.e.notes])).toEqual([["19.96", due, "Pix: ana@pix"]]);
    const closed = await commissionsOfMonth(actor, last.slice(0, 7));
    expect(closed[0].closed).toMatchObject({ amount: "19.96", orders: 1 });
    expect((await listSellers(actor)).length).toBe(2);
  });

  it("comissão por faixa: pedido que alcança a faixa usa o % maior; faixas salvas em ordem", async () => {
    const { actor, unit, id } = await setup();
    const bia = await saveSeller(actor, null, { name: "Bia", commissionPct: "10",
      commissionTiers: [{ fromPacks: 500, pct: "14" }, { fromPacks: 2, pct: "12" }, { fromPacks: 2, pct: "12,5" }] });
    expect(bia.commissionTiers).toEqual([{ fromPacks: 2, pct: "12.50" }, { fromPacks: 500, pct: "14.00" }]);
    await expect(saveSeller(actor, null, { name: "Ruim", commissionTiers: [{ fromPacks: 1, pct: "5" }] })).rejects.toMatchObject({ code: "validation" });
    const o = (await createOrder(actor, { kind: "pronta_entrega", unitId: unit, sellerId: bia.id, customerName: "Loja", lines: [{ itemId: id("KIT-1"), qty: 4 }] }))!;
    await markPaid(actor, o.id, { paymentMethod: "pix" });
    const [r] = await commissionsOfMonth(actor, month);
    expect([r.base, r.amount, r.pct, r.tiered]).toEqual([19960n, 2495n, "12.50", 1]);
  });
});
