import { beforeEach, describe, expect, it } from "vitest";
import { listItems } from "@/server/modules/catalog/catalog";
import { seedColecaoOrigem } from "@/server/modules/catalog/seed-origem";
import { financeOverview } from "@/server/modules/finance/finance";
import { getCompany, listCompanies } from "@/server/modules/organizations/organizations";
import { createOrder, getOrder } from "@/server/modules/sales/orders";
import { importSaleInvoices, linkSaleInvoice, markNoOrder, parseSaleXml, saleInvoicesBoard } from "@/server/modules/sales/sale-invoices";
import { addDays, todayIn } from "@/server/lib/dates";
import { adminSql, makeOrg, resetDb } from "../helpers";

beforeEach(resetDb);
const today = todayIn("America/Sao_Paulo");

/** XML no formato que o Base exporta (nfeProc autorizado), com só o que o ERP lê. */
function nfe(n: number, destTag: string, total: string, day = today, emit = "70558572000176") {
  const key = `4226127055857200017655001${String(n).padStart(9, "0")}1904766737`.slice(0, 44);
  return `<?xml version="1.0" encoding="UTF-8"?><nfeProc versao="4.00" xmlns="http://www.portalfiscal.inf.br/nfe"><NFe><infNFe versao="4.00" Id="NFe${key}">`
    + `<ide><nNF>${n}</nNF><serie>1</serie><dhEmi>${day}T13:27:55-03:00</dhEmi><tpNF>1</tpNF><verProc>Base by Asaas</verProc></ide>`
    + `<emit><CNPJ>${emit}</CNPJ><xNome>EMPRESA</xNome></emit><dest>${destTag}</dest><total><ICMSTot><vNF>${total}</vNF></ICMSTot></total></infNFe></NFe>`
    + `<protNFe><infProt><chNFe>${key}</chNFe><cStat>100</cStat></infProt></protNFe></nfeProc>`;
}
const cancel = (key: string) => `<procEventoNFe><evento><infEvento><tpEvento>110111</tpEvento><chNFe>${key}</chNFe></infEvento></evento></procEventoNFe>`;

async function setup() {
  const o = await makeOrg("Guardiões");
  await seedColecaoOrigem(o.actor);
  const [company] = await listCompanies(o.actor);
  const { units } = await getCompany(o.actor, company.id);
  await adminSql()`update erp.companies set cnpj = '70558572000176' where id = ${company.id}`;
  const kit = (await listItems(o.actor)).find((r) => r.item.sku === "KIT-1")!.item.id;
  const base = { kind: "pronta_entrega", unitId: units[0].id, alreadyDelivered: true, lines: [{ itemId: kit, qty: 1 }] };
  const posto = (await createOrder(o.actor, { ...base, customerName: "Posto Cidade Ltda", customerDoc: "11222333000181", channel: "revenda",
    modality: "faturada", paymentDays: 28 } as never))!;
  const ml1 = (await createOrder(o.actor, { ...base, customerName: "Fulano", customerDoc: "52998224725", channel: "manual",
    payment: { paymentMethod: "pix", paidOn: today } } as never))!;
  return { ...o, posto, ml1 };
}

describe("notas fiscais de venda (XML do Base)", () => {
  it("lê, guarda uma vez, liga sozinho pelo CPF/CNPJ + valor e o faturado ganha vencimento", async () => {
    const { actor, posto, ml1 } = await setup();
    const postoTotal = (await getOrder(actor, posto.id)).order.total;
    const files = [
      { name: "10.xml", content: nfe(10, "<CNPJ>11222333000181</CNPJ><xNome>POSTO CIDADE LTDA</xNome>", postoTotal) },
      { name: "7.xml", content: nfe(7, "<CPF>52998224725</CPF><xNome>FULANO</xNome>", ml1.total) },
      { name: "8.xml", content: nfe(8, "<CPF>52998224725</CPF><xNome>FULANO</xNome>", ml1.total) },   // gêmea: não dá para saber
      { name: "1.xml", content: nfe(1, "<CPF>52998224725</CPF><xNome>FULANO</xNome>", "39.90") },     // sem pedido
      { name: "outra.xml", content: nfe(2, "<CPF>52998224725</CPF>", "10.00", today, "11111111000191") },
      { name: "lixo.xml", content: "<html/>" },
    ];
    const r = await importSaleInvoices(actor, files);
    expect(r).toMatchObject({ read: 5, created: 4, repeated: 0 });
    expect(r.linked).toEqual([{ number: 10, order: posto.number }]);
    expect(r.problems.join(" ")).toMatch(/outro CNPJ/);
    expect(r.problems.join(" ")).toMatch(/lixo\.xml/);

    const p = (await getOrder(actor, posto.id)).order;
    expect(p).toMatchObject({ invoiceNumber: "10", invoicedOn: today, paymentDueOn: addDays(today, 28) });
    const f = await financeOverview(actor, { view: "receber" });
    expect(f.entries.find((x) => x.e.orderId === posto.id)!.e.dueOn).toBe(addDays(today, 28));

    // de novo: nada duplica
    expect((await importSaleInvoices(actor, files.slice(0, 1))).repeated).toBe(1);

    let b = await saleInvoicesBoard(actor);
    expect(b.unlinked.map((n) => n.number).sort()).toEqual([1, 7, 8]);
    expect(b.missing.map((o) => o.number)).toEqual([ml1.number]);
    // liga à mão a 7 ao pedido; a 8 continua solta
    await linkSaleInvoice(actor, { invoiceId: b.unlinked.find((n) => n.number === 7)!.id, orderId: ml1.id });
    expect((await getOrder(actor, ml1.id)).order.invoiceNumber).toBe("7");
    b = await saleInvoicesBoard(actor);
    expect(b.missing).toHaveLength(0);
    // a NF 1 era teste: "não é de pedido" tira da lista
    await markNoOrder(actor, b.unlinked.find((n) => n.number === 1)!.id, true);
    expect((await saleInvoicesBoard(actor)).unlinked.map((n) => n.number)).toEqual([8]);

    // cancelamento no Base desliga a nota do pedido
    const key = parseSaleXml(files[0].content).accessKey;
    expect((await importSaleInvoices(actor, [{ name: "canc.xml", content: cancel(key) }])).canceled).toBe(1);
    expect((await getOrder(actor, posto.id)).order.invoiceNumber).toBeNull();
  });
});
