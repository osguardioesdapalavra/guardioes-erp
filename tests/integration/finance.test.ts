import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { listItems } from "@/server/modules/catalog/catalog";
import { seedColecaoOrigem } from "@/server/modules/catalog/seed-origem";
import { cancelEntry, createEntry, financeOverview, mercadoLivreBoard, reopenEntry, saveAccount, settleEntries } from "@/server/modules/finance/finance";
import { counterpartyNames, looksSame, normName } from "@/server/modules/finance/counterparty";
import { getCompany, listCompanies } from "@/server/modules/organizations/organizations";
import { importFiscalDocs, mapPurchaseLines, postPurchase } from "@/server/modules/purchasing/purchasing";
import { cancelOrder, createOrder, getOrder } from "@/server/modules/sales/orders";
import { addDays, todayIn } from "@/server/lib/dates";
import { adminSql, makeOrg, resetDb } from "../helpers";

beforeEach(resetDb);

async function setup() {
  const o = await makeOrg("Guardiões");
  await seedColecaoOrigem(o.actor);
  const [company] = await listCompanies(o.actor);
  const { units } = await getCompany(o.actor, company.id);
  const all = await listItems(o.actor);
  const id = (sku: string) => all.find((r) => r.item.sku === sku)!.item.id;
  return { ...o, unit: units[0].id, id };
}
const cliente = { customerName: "Maria Cliente", customerEmail: "maria@exemplo.com" };
const today = todayIn("America/Sao_Paulo");

describe("financeiro · a receber nasce dos pedidos", () => {
  it("ML com tarifa e liberação, pix liquidado na hora, fiado em aberto; baixa marca o pedido como pago", async () => {
    const { actor, unit, id } = await setup();
    const ml = (await createOrder(actor, { ...cliente, kind: "pronta_entrega", channel: "mercado_livre", unitId: unit, externalRef: "ML-1",
      lines: [{ itemId: id("KIT-3"), qty: 1, unitPrice: "149,70" }], soldOn: today, alreadyDelivered: true,
      payment: { paymentMethod: "Mercado Livre", paidOn: today } }))!;
    const admin = adminSql();
    await admin`update erp.orders set price_detail = '{"liquido":"106.85"}' where id = ${ml.id}`;
    const pix = (await createOrder(actor, { ...cliente, kind: "pronta_entrega", channel: "manual", unitId: unit, alreadyDelivered: true,
      lines: [{ itemId: id("KIT-1"), qty: 1 }], soldOn: "2026-11-11", payment: { paymentMethod: "pix", paidOn: "2026-11-11" } }))!;
    const fiado = (await createOrder(actor, { ...cliente, kind: "pronta_entrega", channel: "manual", unitId: unit, alreadyDelivered: true,
      lines: [{ itemId: id("KIT-1"), qty: 1 }], paymentDueOn: "2026-11-15" }))!;

    const f = await financeOverview(actor, { view: "receber" });
    const byOrder = (oid: string) => f.entries.find((x) => x.e.orderId === oid)?.e;
    // Mercado Livre: previsão de 13 dias, mas só libera depois da entrega → não dá baixa sozinho (confere na tela Mercado Livre)
    expect(byOrder(ml.id)).toMatchObject({ status: "aberto", amount: "149.70", fee: "42.85", dueOn: addDays(today, 13), autoSettle: false });
    const mlb = await mercadoLivreBoard(actor);
    expect(mlb).toMatchObject({ pending: 10685n, late: 0n, balance: 0n });
    expect(mlb.rows[0]).toMatchObject({ number: String(ml.number), net: "106.85" });
    expect(byOrder(fiado.id)).toMatchObject({ status: "aberto", amount: "49.90", dueOn: "2026-11-15" });
    expect(byOrder(pix.id)).toBeUndefined();                                         // já liquidado
    const liq = await financeOverview(actor, { view: "liquidados" });
    expect(liq.entries.find((x) => x.e.orderId === pix.id)!.e).toMatchObject({ status: "liquidado", settledOn: "2026-11-11" });
    expect(f.totals.recOpen).toBe(10685n + 4990n);
    expect(f.accounts.map((a) => a.name)).toEqual(expect.arrayContaining(["Mercado Pago", "Mercado Livre", "Banco", "Dinheiro"]));

    // venda do site paga há dias: o Mercado Pago já liberou → liquidada sozinha na conta Mercado Pago
    const site = (await createOrder(actor, { ...cliente, kind: "pronta_entrega", channel: "site", unitId: unit, alreadyDelivered: true, externalRef: "GP-1",
      lines: [{ itemId: id("KIT-1"), qty: 1 }], soldOn: "2026-10-25", payment: { paymentMethod: "Mercado Pago", paidOn: "2026-10-25" } }))!;
    const s2 = await financeOverview(actor, { view: "liquidados" });
    const se = s2.entries.find((x) => x.e.orderId === site.id)!;
    expect(se.e).toMatchObject({ status: "liquidado", settledOn: "2026-10-25" });
    expect(se.account).toBe("Mercado Pago");
    // desfazer a baixa desliga a automática (não volta a liquidar sozinho)
    await reopenEntry(actor, se.e.id);
    expect((await financeOverview(actor)).entries.find((x) => x.e.orderId === site.id)!.e.status).toBe("aberto");

    // a sincronização é idempotente
    await financeOverview(actor);
    const [{ n }] = await admin`select count(*)::int as n from erp.fin_entries where status <> 'cancelado'`;
    expect(n).toBe(4);

    // recebeu o fiado: baixa com valor menor vira tarifa e o pedido passa a constar como pago
    const banco = f.accounts.find((a) => a.name === "Banco")!;
    await settleEntries(actor, { ids: [byOrder(fiado.id)!.id], settledOn: "2026-11-16", accountId: banco.id, received: "47,90" });
    const { order } = await getOrder(actor, fiado.id);
    expect(order.paidAt).not.toBeNull();
    const after = await financeOverview(actor);
    expect(after.accounts.find((a) => a.id === banco.id)!.balance).toBe(4990n + 4790n);   // o pix também caiu no banco
    await expect(settleEntries(actor, { ids: [byOrder(fiado.id)!.id], settledOn: "2026-11-16", accountId: banco.id }))
      .rejects.toMatchObject({ code: "invalid_state" });

    // pedido cancelado cancela o a receber
    await cancelOrder(actor, ml.id, "teste");
    expect((await financeOverview(actor)).entries.find((x) => x.e.orderId === ml.id)).toBeUndefined();
    await admin.end();
  });

  it("compra lançada vira a pagar; despesa fixa repete por mês; conta com saldo inicial", async () => {
    const { actor, unit, id } = await setup();
    const fx = (n: string) => ({ name: n, content: readFileSync(`tests/fixtures/nfe/${n}`, "utf8") });
    const r = await importFiscalDocs(actor, { unitId: unit, files: [fx("35261144914992001371570010171306481171306488.xml"),
      fx("35261151904525000192550010000053061739943271-procNFe.xml")] });
    const pid = r.created[0].id;
    await mapPurchaseLines(actor, pid, [{ lineNo: 1, treatment: "estoque", itemId: id("SACHE-100X150"), factor: "1" }]);
    await postPurchase(actor, pid);
    const pay = await financeOverview(actor, { view: "pagar" });
    // Packster: 3 parcelas de 618,26 vencidas na emissão (pago adiantado) já entram pagas; 148,38 fica para 03/12; frete do CT-e à parte
    const mine = pay.entries.filter((x) => x.e.purchaseId === pid).map((x) => x.e);
    expect(mine.map((e) => [e.amount, e.dueOn, e.category]).sort()).toEqual([
      ["129.87", "2026-11-05", "Frete e envio"], ["148.38", "2026-12-03", "Compras de material"]]);
    expect(mine.find((e) => e.category === "Frete e envio")!.counterparty).toContain("RODONAVES");
    const paidOnes = (await financeOverview(actor, { view: "liquidados" })).entries.filter((x) => x.e.purchaseId === pid);
    expect(paidOnes.map((x) => [x.e.amount, x.e.settledOn])).toEqual([["618.26", "2026-11-05"], ["618.26", "2026-11-05"], ["618.26", "2026-11-05"]]);
    await expect(cancelEntry(actor, pay.entries[0].e.id)).rejects.toMatchObject({ code: "invalid_state" });

    const rows = await createEntry(actor, { direction: "pagar", description: "Energia", category: "Energia elétrica", amount: "180", dueOn: "2026-01-31", repeatMonths: 3 });
    expect(rows.map((x) => x.dueOn)).toEqual(["2026-01-31", "2026-02-28", "2026-03-31"]);
    await cancelEntry(actor, rows[2].id);

    const conta = await saveAccount(actor, null, { name: "Nubank PJ", kind: "banco", openingBalance: "1.000,00" });
    await settleEntries(actor, { ids: [rows[0].id], settledOn: "2026-01-31", accountId: conta.id });
    let o = await financeOverview(actor);
    expect(o.accounts.find((a) => a.id === conta.id)!.balance).toBe(82000n);
    await reopenEntry(actor, rows[0].id);
    o = await financeOverview(actor);
    expect(o.accounts.find((a) => a.id === conta.id)!.balance).toBe(100000n);

    // pagar pela janela: forma, detalhe, juros quando paga a mais, desconto quando paga a menos
    await settleEntries(actor, { ids: [rows[0].id], settledOn: "2026-02-02", accountId: conta.id, received: "183,60",
      paymentMethod: "Pix", paymentDetail: "Banco do Brasil, comprovante 123" });
    let liq = (await financeOverview(actor, { view: "liquidados" })).entries.find((x) => x.e.id === rows[0].id)!.e;
    expect(liq).toMatchObject({ amount: "180.00", fee: "3.60", paymentMethod: "Pix", paymentDetail: "Banco do Brasil, comprovante 123" });
    o = await financeOverview(actor);
    expect(o.accounts.find((a) => a.id === conta.id)!.balance).toBe(100000n - 18360n);
    await settleEntries(actor, { ids: [rows[1].id], settledOn: "2026-02-28", accountId: conta.id, received: "170", paymentMethod: "Boleto" });
    liq = (await financeOverview(actor, { view: "liquidados" })).entries.find((x) => x.e.id === rows[1].id)!.e;
    expect(liq).toMatchObject({ amount: "170.00", fee: "0.00", paymentMethod: "Boleto" });
    expect(liq.notes).toContain("Desconto de 10,00");
    await reopenEntry(actor, rows[1].id);
    liq = (await financeOverview(actor, { view: "pagar" })).entries.find((x) => x.e.id === rows[1].id)!.e;
    expect(liq).toMatchObject({ status: "aberto", paymentMethod: null, paymentDetail: null, amount: "180.00", notes: null });
    await expect(settleEntries(actor, { ids: [rows[1].id], settledOn: "2026-02-28", accountId: conta.id, paymentMethod: "Cheque" as never }))
      .rejects.toThrow();
  });
});


describe("financeiro · um nome por fornecedor", () => {
  it("sugere os nomes, junta grafias iguais, pede confirmação para parecido e cadastra o fornecedor novo", async () => {
    const { actor } = await setup();
    const base = { direction: "pagar" as const, description: "Manutenção", category: "Outras despesas", amount: "50", dueOn: "2026-12-01" };
    await createEntry(actor, { ...base, counterparty: "Formigari Informática" });
    expect(await counterpartyNames(actor, "pagar")).toContain("Formigari Informática");     // virou fornecedor cadastrado
    const [same] = await createEntry(actor, { ...base, counterparty: "FORMIGARI INFORMATICA LTDA" });
    expect(same.counterparty).toBe("Formigari Informática");                                // mesma empresa, outra grafia
    await expect(createEntry(actor, { ...base, counterparty: "Formigari" })).rejects.toMatchObject({ code: "validation" });
    const [other] = await createEntry(actor, { ...base, counterparty: "Formigari", counterpartyNew: true });
    expect(other.counterparty).toBe("Formigari");
    expect(normName("Formigari Informática LTDA.")).toBe("formigari informatica");
    expect(looksSame("Kalunga", "Casa do Construtor")).toBe(false);
  });
});
