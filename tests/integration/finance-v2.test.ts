import { beforeEach, describe, expect, it } from "vitest";
import {
  accountBalances, accountStatement, cancelEntry, createEntry, createTransfer, listEntries, reopenEntry, saveAccount, settleEntries, updateEntry,
} from "@/server/modules/finance/finance";
import { addDays, todayIn } from "@/server/lib/dates";
import { makeOrg, resetDb } from "../helpers";

beforeEach(resetDb);
const today = todayIn("America/Sao_Paulo");
const month = today.slice(0, 7);
const shift = (m: string, n: number) => { const [y, mo] = m.split("-").map(Number); const d = new Date(Date.UTC(y, mo - 1 + n, 1)); return d.toISOString().slice(0, 7); };

describe("financeiro · lançar e acompanhar (entrega 1)", () => {
  it("parcelado divide o valor; mensal repete; não pode os dois nem nascer pago em várias vezes", async () => {
    const { actor } = await makeOrg("Guardiões");
    const p = await createEntry(actor, { direction: "pagar", description: "Impressora", category: "Equipamentos", amount: "1000", dueOn: "2026-01-31", installments: 3 });
    expect(p.map((x) => [x.description, x.amount, x.dueOn])).toEqual([
      ["Impressora (1/3)", "333.34", "2026-01-31"], ["Impressora (2/3)", "333.33", "2026-02-28"], ["Impressora (3/3)", "333.33", "2026-03-31"]]);
    const m = await createEntry(actor, { direction: "pagar", description: "Internet", category: "Ferramentas e sistemas", amount: "99,90", dueOn: "2026-01-10", repeatMonths: 2 });
    expect(m.map((x) => x.amount)).toEqual(["99.90", "99.90"]);
    await expect(createEntry(actor, { direction: "pagar", description: "Xis", category: "Outras despesas", amount: "10", dueOn: "2026-01-10", repeatMonths: 2, installments: 2 }))
      .rejects.toThrow(/OU/);
    await expect(createEntry(actor, { direction: "pagar", description: "Xis", category: "Outras despesas", amount: "10", dueOn: today, installments: 2, settleNow: true, accountId: p[0].orgId }))
      .rejects.toThrow();
  });

  it("lançar já pago grava forma e conta; editar muda tudo; valor de pago só depois de desfazer", async () => {
    const { actor } = await makeOrg("Guardiões");
    const conta = (await accountBalances(actor)).find((a) => a.name === "Banco")!;
    const [e] = await createEntry(actor, { direction: "pagar", description: "Contador", category: "Contador", amount: "300", dueOn: today,
      settleNow: true, accountId: conta.id, paymentMethod: "Pix", paymentDetail: "comprovante 1" });
    expect(e).toMatchObject({ status: "liquidado", settledOn: today, paymentMethod: "Pix", paymentDetail: "comprovante 1" });
    await expect(updateEntry(actor, e.id, { description: "Contador", category: "Contador", amount: "350", dueOn: today, settledOn: today, accountId: conta.id }))
      .rejects.toThrow(/desfaça a baixa/);
    await updateEntry(actor, e.id, { description: "Contador novembro", category: "Contador", amount: "300", dueOn: today, settledOn: today, accountId: conta.id,
      paymentMethod: "Boleto", paymentDetail: "" });
    let l = await listEntries(actor, { st: "liquidados" });
    expect(l.rows.find((r) => r.id === e.id)).toMatchObject({ description: "Contador novembro", payment_method: "Boleto", payment_detail: null });
    await reopenEntry(actor, e.id);
    await updateEntry(actor, e.id, { description: "Contador novembro", category: "Contador", amount: "350", dueOn: today });
    l = await listEntries(actor, {});
    expect(l.rows.find((r) => r.id === e.id)).toMatchObject({ amount: "350.00", status: "aberto" });
  });

  it("totais do topo usam os filtros e servem de filtro; vencidos de outro mês aparecem", async () => {
    const { actor } = await makeOrg("Guardiões");
    const old = addDays(`${shift(month, -1)}-15`, 0);
    await createEntry(actor, { direction: "pagar", description: "Atrasada", category: "Outras despesas", amount: "50", dueOn: old });
    await createEntry(actor, { direction: "pagar", description: "Hoje", category: "Outras despesas", amount: "20", dueOn: today });
    await createEntry(actor, { direction: "receber", description: "Venda feira", category: "Outras receitas", amount: "80", dueOn: today });
    const all = await listEntries(actor, {});
    expect(all.chips.vencidos).toEqual({ n: 1, in: 0n, out: 5000n, v: 5000n });
    expect(all.chips.hoje).toEqual({ n: 2, in: 8000n, out: 2000n, v: 10000n });
    expect(all.rows.map((r) => r.description).sort()).toEqual(["Hoje", "Venda feira"]);    // o mês; a atrasada só no filtro de vencidos
    expect((await listEntries(actor, { st: "vencidos" })).rows.map((r) => r.description)).toEqual(["Atrasada"]);
    const pay = await listEntries(actor, { dir: "pagar" });
    expect(pay.chips.hoje).toEqual({ n: 1, in: 0n, out: 2000n, v: 2000n });
    expect(pay.totals).toEqual({ in: 0n, out: 2000n });
    expect((await listEntries(actor, { q: "feira" })).rows).toHaveLength(1);
    expect((await listEntries(actor, { q: "atrasada" })).rows).toHaveLength(1);   // busca olha todos os meses
    expect((await listEntries(actor, { month: shift(month, -1) })).rows.map((r) => r.description)).toEqual(["Atrasada"]);
  });

  it("transferência mexe só no saldo das contas, fica fora da lista e aparece no extrato; cancelar desfaz as duas pontas", async () => {
    const { actor } = await makeOrg("Guardiões");
    let acc = await accountBalances(actor);
    const mp = acc.find((a) => a.name === "Mercado Pago")!, banco = acc.find((a) => a.name === "Banco")!;
    await saveAccount(actor, mp.id, { name: "Mercado Pago", kind: "marketplace", openingBalance: "500" });
    await expect(createTransfer(actor, { fromId: mp.id, toId: mp.id, amount: "10", on: today })).rejects.toThrow(/mesma conta/);
    const tid = await createTransfer(actor, { fromId: mp.id, toId: banco.id, amount: "200", on: today });
    acc = await accountBalances(actor);
    expect(acc.find((a) => a.id === mp.id)!.balance).toBe(30000n);
    expect(acc.find((a) => a.id === banco.id)!.balance).toBe(20000n);
    expect((await listEntries(actor, {})).rows).toHaveLength(0);
    const st = await accountStatement(actor, banco.id);
    expect(st.lines.map((l) => [l.description, l.value, l.balance])).toEqual([["Transferência de Mercado Pago", 20000n, 20000n]]);
    expect(st).toMatchObject({ startBalance: 0n, endBalance: 20000n, inflow: 20000n, outflow: 0n });
    const any = st.lines[0];
    await expect(reopenEntry(actor, any.id)).rejects.toThrow(/transferência/);
    await cancelEntry(actor, any.id);
    acc = await accountBalances(actor);
    expect(acc.find((a) => a.id === mp.id)!.balance).toBe(50000n);
    expect(acc.find((a) => a.id === banco.id)!.balance).toBe(0n);
    expect(tid).toBeTruthy();
  });

  it("extrato: saldo anterior conta o saldo inicial e os meses passados; saldo depois de cada linha", async () => {
    const { actor } = await makeOrg("Guardiões");
    const banco = (await accountBalances(actor)).find((a) => a.name === "Banco")!;
    await saveAccount(actor, banco.id, { name: "Banco", kind: "banco", openingBalance: "1.000,00", openingOn: "2026-01-01" });
    const prev = `${shift(month, -1)}-10`;
    const [a] = await createEntry(actor, { direction: "pagar", description: "Mês passado", category: "Outras despesas", amount: "100", dueOn: prev });
    await settleEntries(actor, { ids: [a.id], settledOn: prev, accountId: banco.id });
    const [b] = await createEntry(actor, { direction: "receber", description: "Entrada", category: "Outras receitas", amount: "50", dueOn: today });
    const [c] = await createEntry(actor, { direction: "pagar", description: "Saída", category: "Outras despesas", amount: "30", dueOn: today });
    await settleEntries(actor, { ids: [b.id, c.id], settledOn: today, accountId: banco.id });
    const st = await accountStatement(actor, banco.id);
    expect(st.startBalance).toBe(90000n);
    expect(st.lines.map((l) => l.balance)).toEqual([95000n, 92000n]);
    expect(st.endBalance).toBe(92000n);
  });
});
