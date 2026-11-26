import { beforeEach, describe, expect, it } from "vitest";
import { accountBalances, createEntry, createTransfer, saveAccount, settleEntries } from "@/server/modules/finance/finance";
import { financeInsights } from "@/server/modules/insights/finance-insights";
import { addDays, todayIn } from "@/server/lib/dates";
import { makeOrg, resetDb } from "../helpers";

beforeEach(resetDb);
const today = todayIn("America/Sao_Paulo");

describe("gráficos do financeiro", () => {
  it("caixa projetado: saldo de hoje + entradas − saídas por semana; atrasados na 1ª semana; avisa quando fica negativo", async () => {
    const { actor } = await makeOrg("Guardiões");
    const acc = await accountBalances(actor);
    const banco = acc.find((a) => a.name === "Banco")!, mp = acc.find((a) => a.name === "Mercado Pago")!;
    await saveAccount(actor, banco.id, { name: "Banco", kind: "banco", openingBalance: "1000" });
    await createTransfer(actor, { fromId: banco.id, toId: mp.id, amount: "100", on: today });          // não muda o total
    await createEntry(actor, { direction: "pagar", description: "Atrasada", category: "Outras despesas", amount: "200", dueOn: addDays(today, -3) });
    await createEntry(actor, { direction: "receber", description: "Feira", category: "Outras receitas", amount: "300", dueOn: addDays(today, 9) });
    await createEntry(actor, { direction: "pagar", description: "Filamento", category: "Compras de material", amount: "1500", dueOn: addDays(today, 16) });
    const f = await financeInsights(actor, { weeks: 4 });
    expect(f.cashNow).toBe(100000n);
    expect(f.cash.map((w) => [w.inflow, w.outflow, w.balance])).toEqual([
      [0n, 20000n, 80000n], [30000n, 0n, 110000n], [0n, 150000n, -40000n], [0n, 0n, -40000n]]);
    expect(f.cash[0].late).toEqual({ inflow: 0n, outflow: 20000n });
    expect(f.firstNegative?.from).toBe(addDays(today, 14));
    expect(f.lowest.balance).toBe(-40000n);
  });

  it("entradas × saídas do mês, despesas por categoria, tarifa por canal e vencimentos", async () => {
    const { actor } = await makeOrg("Guardiões");
    const banco = (await accountBalances(actor)).find((a) => a.name === "Banco")!;
    const [a] = await createEntry(actor, { direction: "receber", description: "Venda", category: "Outras receitas", amount: "500", dueOn: today });
    const [b] = await createEntry(actor, { direction: "pagar", description: "Contador", category: "Contador", amount: "120", dueOn: today });
    await settleEntries(actor, { ids: [a.id, b.id], settledOn: today, accountId: banco.id });
    await createEntry(actor, { direction: "pagar", description: "Luz", category: "Energia", amount: "80", dueOn: addDays(today, 40) });
    const f = await financeInsights(actor, { months: 3, historyDays: 30 });
    expect(f.monthly).toHaveLength(3);
    expect(f.monthNow).toMatchObject({ inflow: 50000n, outflow: 12000n, result: 38000n });
    expect(f.expenses.find((e) => e.category === "Contador")).toMatchObject({ value: 12000n, paid: 12000n });
    expect(f.aging.pagar.later).toBe(8000n);
    expect(f.history.at(-1)).toEqual({ d: today, balance: 38000n });
    expect(f.history).toHaveLength(30);
  });
});

describe("resultado do mês", () => {
  it("vendas − tarifas − custo do vendido − variáveis − fixas; compra de material fica fora; ponto de equilíbrio", async () => {
    const { seedColecaoOrigem } = await import("@/server/modules/catalog/seed-origem");
    const { listItems } = await import("@/server/modules/catalog/catalog");
    const { moveStock } = await import("@/server/modules/inventory/inventory");
    const { getCompany, listCompanies } = await import("@/server/modules/organizations/organizations");
    const { createOrder } = await import("@/server/modules/sales/orders");
    const { monthResult } = await import("@/server/modules/insights/finance-insights");
    const { actor } = await makeOrg("Guardiões");
    await seedColecaoOrigem(actor);
    const [company] = await listCompanies(actor);
    const unit = (await getCompany(actor, company.id)).units[0].id;
    const all = await listItems(actor);
    const id = (sku: string) => all.find((r) => r.item.sku === sku)!.item.id;
    await moveStock(actor, { itemId: id("PACOTE-ORIGEM"), unitId: unit, kind: "entrada", qty: "10", unitCost: "7.29", reason: "abertura" });
    await moveStock(actor, { itemId: id("ENVELOPE-ENVIO"), unitId: unit, kind: "entrada", qty: "10", unitCost: "0.5", reason: "abertura" });
    await createOrder(actor, { customerName: "Ana", kind: "pronta_entrega", channel: "manual", unitId: unit, lines: [{ itemId: id("KIT-1"), qty: 2 }],
      soldOn: today, payment: { paymentMethod: "pix", paidOn: today } } as never);
    await createEntry(actor, { direction: "pagar", description: "Contador", category: "Contador", amount: "50", dueOn: today });
    await createEntry(actor, { direction: "pagar", description: "Envelopes", category: "Embalagem", amount: "5", dueOn: today });
    await createEntry(actor, { direction: "pagar", description: "Filamento", category: "Compras de material", amount: "300", dueOn: today });
    const { cur } = await monthResult(actor);
    expect(cur).toMatchObject({ orders: 1, packs: 2, gross: 9980n, fees: 0n, net: 9980n, cogs: 1458n, variable: 500n,
      contribution: 8022n, fixed: 5000n, result: 3022n });
    expect(cur.below.stockPurchases).toBe(30000n);
    expect(cur.mcPct).toBeCloseTo(80.38, 1);
    expect(Number(cur.breakEven)).toBeGreaterThan(6200);   // 50,00 ÷ 80,38% ≈ 62,20
    expect(Number(cur.breakEven)).toBeLessThan(6240);
  });
});
