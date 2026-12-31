import { beforeEach, describe, expect, it } from "vitest";
import { accountBalances, createEntry } from "@/server/modules/finance/finance";
import { createCardPurchase, saveCard } from "@/server/modules/finance/cards";
import { billRange, billsBoard } from "@/server/modules/finance/bills";
import { monthResult } from "@/server/modules/insights/finance-insights";
import { addDays, todayIn } from "@/server/lib/dates";
import { makeOrg, resetDb } from "../helpers";

beforeEach(resetDb);
const today = todayIn("America/Sao_Paulo");

describe("contas a pagar e a receber", () => {
  it("períodos", () => {
    expect(billRange("2026-12-30", { preset: "7" })).toEqual({ preset: "7", from: "2026-12-30", to: "2027-01-06" });
    expect(billRange("2026-12-30", { preset: "mes" })).toEqual({ preset: "mes", from: "2026-12-01", to: "2026-12-31" });
    expect(billRange("2026-12-30", { preset: "proximo" })).toEqual({ preset: "proximo", from: "2027-01-01", to: "2027-01-31" });
    expect(billRange("2026-12-30", { preset: "livre", from: "2027-01-05", to: "2027-01-20" })).toMatchObject({ from: "2027-01-05", to: "2027-01-20" });
    expect(billRange("2026-12-30", { preset: "livre", from: "2027-01-20", to: "2027-01-05" })).toMatchObject({ from: "2027-01-20", to: "2027-01-20" });
    expect(billRange("2026-12-30", { preset: "xx" }).preset).toBe("30");
  });

  it("vencidos à parte, período, fatura do cartão, por dia e saldo previsto", async () => {
    const { actor } = await makeOrg("Guardiões");
    const banco = (await accountBalances(actor)).find((a) => a.name === "Banco")!;
    await createEntry(actor, { direction: "pagar", description: "Contador", category: "Contador", amount: "300", dueOn: addDays(today, -3) });
    await createEntry(actor, { direction: "pagar", description: "Aluguel", category: "Aluguel", amount: "1000", dueOn: addDays(today, 5) });
    await createEntry(actor, { direction: "pagar", description: "Longe", category: "Sistemas", amount: "50", dueOn: addDays(today, 60) });
    await createEntry(actor, { direction: "receber", description: "Boleto loja", category: "Outras receitas", amount: "2000", dueOn: addDays(today, 2) });
    const card = await saveCard(actor, null, { name: "Nubank PJ", limit: "5.000,00", owner: "empresa", brand: "Mastercard", payAccountId: banco.id, closingDay: 1, dueDay: 8 });
    await createCardPurchase(actor, { cardId: card.id, description: "Filamento", category: "Filamento", amount: "200", purchasedOn: today });

    const b = await billsBoard(actor, "pagar", { preset: "livre", from: today, to: addDays(today, 45) });
    expect(b.late.map((r) => r.description)).toEqual(["Contador"]);
    expect(b.upcoming.map((r) => r.description)).toEqual(["Aluguel"]);
    expect(b.invUp.map((i) => [i.cardName, i.open])).toEqual([["Nubank PJ", 20000n]]);
    expect(b.totals).toMatchObject({ late: 30000n, period: 120000n });
    expect(b.byDay.reduce((a, d) => a + d.v, 0n)).toBe(120000n);
    // saldo previsto: 0 + 2000 − 300 − 1000 − 200 = 500
    expect(b.cash.end).toBe(50000n);
    // com categoria, a fatura não entra
    expect((await billsBoard(actor, "pagar", { preset: "livre", from: today, to: addDays(today, 45), category: "Aluguel" })).invUp).toEqual([]);
    // só vencidos
    const v = await billsBoard(actor, "pagar", { preset: "vencidos" });
    expect([v.late.length, v.upcoming.length]).toEqual([1, 0]);
    // a receber
    const r = await billsBoard(actor, "receber", { preset: "7" });
    expect(r.upcoming.map((x) => [x.description, x.value])).toEqual([["Boleto loja", 200000n]]);
    expect(r.invUp).toEqual([]);
  });

  it("despesas fixas do mês, uma a uma, com a conta onde estão", async () => {
    const { actor } = await makeOrg("Guardiões");
    await createEntry(actor, { direction: "pagar", description: "Contador dezembro", category: "Contador", amount: "300", dueOn: today });
    const r = (await monthResult(actor, today.slice(0, 7))).cur;
    expect(r.fixedEntries.map((e) => [e.description, e.v])).toEqual([["Contador dezembro", 30000n]]);
    expect(r.fixed).toBe(30000n);
  });
});
