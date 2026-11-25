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
