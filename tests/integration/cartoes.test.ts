import { beforeEach, describe, expect, it } from "vitest";
import { accountBalances, createEntry, financeOverview, reopenEntry, saveAccount, updateEntry } from "@/server/modules/finance/finance";
import {
  cardInvoice, cardsSummary, closingForDue, createCardPurchase, invoiceDueFor, payInvoice, saveCard,
} from "@/server/modules/finance/cards";
import { addDays, todayIn } from "@/server/lib/dates";
import { makeOrg, resetDb } from "../helpers";

beforeEach(resetDb);
const today = todayIn("America/Sao_Paulo");

describe("cartão · datas da fatura", () => {
  it("compra antes do fechamento cai na fatura do mês; no dia do fechamento ou depois, na próxima", () => {
    // fecha dia 1, vence dia 8 (Nubank PF do Daniel)
    expect(invoiceDueFor("2026-11-30", 1, 8)).toBe("2026-12-08");
    expect(invoiceDueFor("2026-12-01", 1, 8)).toBe("2027-01-08");
    expect(invoiceDueFor("2026-12-01", 1, 8, 2)).toBe("2027-03-08");
    // fecha dia 25, vence dia 5 do mês seguinte
    expect(invoiceDueFor("2026-12-24", 25, 5)).toBe("2027-01-05");
    expect(invoiceDueFor("2026-12-25", 25, 5)).toBe("2027-02-05");
    // fim de mês curto
    expect(invoiceDueFor("2027-02-10", 31, 7)).toBe("2027-03-07");
    expect(closingForDue("2027-01-08", 1, 8)).toBe("2027-01-01");
    expect(closingForDue("2027-01-05", 25, 5)).toBe("2026-12-25");
  });
});

describe("cartão · compra, fatura e pagamento", () => {
  it("compra parcelada vai uma parcela por fatura; pagar a fatura é transferência e zera a fatura", async () => {
    const { actor } = await makeOrg("Guardiões");
    const banco = (await accountBalances(actor)).find((a) => a.name === "Banco")!;
    const card = await saveCard(actor, null, { name: "Nubank PJ", limit: "5.000,00", owner: "empresa", brand: "Mastercard",
      payAccountId: banco.id, closingDay: 1, dueDay: 8 });
    const on = addDays(today, -1);
    const rows = await createCardPurchase(actor, { cardId: card.id, description: "Impressora Snapmaker U1", category: "Equipamentos",
      amount: "1000", purchasedOn: on, installments: 3 });
    expect(rows.map((r) => [r.description, r.amount, r.status, r.settledOn])).toEqual([
      ["Impressora Snapmaker U1 (1/3)", "333.34", "liquidado", on],
      ["Impressora Snapmaker U1 (2/3)", "333.33", "liquidado", on],
      ["Impressora Snapmaker U1 (3/3)", "333.33", "liquidado", on]]);
    const dues = rows.map((r) => r.cardDueOn!);
    expect(new Set(dues).size).toBe(3);

    await createCardPurchase(actor, { cardId: card.id, kind: "estorno", description: "Devolução bico", category: "x", amount: "33,34", purchasedOn: on });
    const inv = await cardInvoice(actor, card.id, dues[0].slice(0, 7));
    expect(inv.dueOn).toBe(dues[0]);
    expect(inv.spent).toBe(30000n);
    expect(inv.items).toHaveLength(2);
    expect(inv.free).toBe(500000n - 96666n);

    // a pagar do painel inclui a fatura; caixa não conta o cartão
    let ov = await financeOverview(actor);
    expect(ov.totals.payOpen).toBe(96666n);
    expect(ov.totals.cash).toBe(0n);

    await payInvoice(actor, { cardId: card.id, dueOn: dues[0], fromId: banco.id, amount: "300", on: today });
    const paid = await cardInvoice(actor, card.id, dues[0].slice(0, 7));
    expect(paid.status).toBe("paga");
    expect(paid.payments).toHaveLength(1);
    ov = await financeOverview(actor);
    expect(ov.totals.payOpen).toBe(66666n);
    const bal = await accountBalances(actor);
    expect(bal.find((a) => a.id === banco.id)!.balance).toBe(-30000n);
    expect(bal.find((a) => a.id === card.id)!.balance).toBe(-66666n);

    const sum = (await cardsSummary(actor))[0];
    expect(sum).toMatchObject({ name: "Nubank PJ", owner: "empresa", bestDay: 1, used: 66666n });
  });

  it("cartão não aceita baixa comum, desfazer baixa nem virar conta comum", async () => {
    const { actor } = await makeOrg("Guardiões");
    const card = await saveCard(actor, null, { name: "Nubank PF", owner: "socio", closingDay: 1, dueDay: 8 });
    await expect(createEntry(actor, { direction: "pagar", description: "Luz", category: "Outras despesas", amount: "10", dueOn: today,
      settleNow: true, accountId: card.id })).rejects.toThrow(/Despesa no cartão/);
    const [c] = await createCardPurchase(actor, { cardId: card.id, description: "Filamento", category: "Compras de material", amount: "100", purchasedOn: today });
    await expect(reopenEntry(actor, c.id)).rejects.toThrow(/cartão/);
    await expect(saveAccount(actor, card.id, { name: "Xis", kind: "banco" })).rejects.toThrow(/Editar cartão/);
    // editar a data da compra à vista muda a fatura
    const before = addDays(today, -40);
    await updateEntry(actor, c.id, { description: "Filamento PLA", category: "Compras de material", dueOn: c.dueOn, settledOn: before });
    const inv = await cardInvoice(actor, card.id, invoiceDueFor(before, 1, 8).slice(0, 7));
    expect(inv.items.map((r) => r.description)).toEqual(["Filamento PLA"]);
    await expect(saveCard(actor, null, { name: "Ruim", owner: "empresa", closingDay: 1, dueDay: 8, payAccountId: card.id })).rejects.toThrow(/não por outro cartão/);
  });
});
