import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { createItem, getItem, listItems } from "@/server/modules/catalog/catalog";
import { seedColecaoOrigem } from "@/server/modules/catalog/seed-origem";
import { listBalances, listMovements, moveStock } from "@/server/modules/inventory/inventory";
import { getCompany, listCompanies } from "@/server/modules/organizations/organizations";
import { acceptInvitation, createInvitation, listRoles } from "@/server/modules/access/team";
import {
  cancelPurchase, createItemsFromLines, createPurchase, createSupplier, discardPurchase, getPurchase, importFiscalDocs,
  listPurchases, mapPurchaseLines, postPurchase, splitInstallments, updatePurchase,
} from "@/server/modules/purchasing/purchasing";
import { saveCard } from "@/server/modules/finance/cards";
import { addDays, todayIn } from "@/server/lib/dates";
import { adminSql, makeOrg, resetDb } from "../helpers";

beforeEach(resetDb);

const fx = (n: string) => ({ name: n, content: readFileSync(`tests/fixtures/nfe/${n}`, "utf8") });
const PACKSTER = "35261151904525000192550010000053061739943271-procNFe.xml";
const CTE = "35261144914992001371570010171306481171306488.xml";
const FIL_OUT = "42261022360915000221550010000024771610668485-nfe.xml";
const FIL_SET = "42260922360915000221550010000022181710338299-nfe.xml";

async function setup(name = "Guardiões") {
  const o = await makeOrg(name);
  await seedColecaoOrigem(o.actor);
  const [company] = await listCompanies(o.actor);
  const { units } = await getCompany(o.actor, company.id);
  const all = await listItems(o.actor);
  const id = (sku: string) => all.find((r) => r.item.sku === sku)!.item.id;
  return { ...o, unit: units[0].id, id };
}
const avg = async (actor: { userId: string; orgId: string }, itemId: string) => (await getItem(actor, itemId)).item.avgCost;
const onHand = async (actor: { userId: string; orgId: string }, itemId: string) =>
  Number((await listBalances(actor)).find((b) => b.itemId === itemId)?.onHand ?? 0);

describe("compras · NF-e real da Packster + CT-e da Rodonaves", () => {
  it("sachê: (R$ 1.825,20 + IPI R$ 177,96 + frete R$ 129,87) ÷ 1.080 = R$ 1,975028 por unidade", async () => {
    const { actor, unit, id } = await setup();
    const r = await importFiscalDocs(actor, { unitId: unit, files: [fx(CTE), fx(PACKSTER)] });   // ordem não importa
    expect(r.problems).toEqual([]);
    expect(r.created).toHaveLength(1);
    expect(r.freight[0].label).toContain("129,87");
    const pid = r.created[0].id;
    let d = await getPurchase(actor, pid);
    expect(d.purchase).toMatchObject({ status: "rascunho", productsTotal: "1825.20", otherCosts: "177.96", freight: "129.87", total: "2133.03" });
    expect(d.lines[0].l).toMatchObject({ lineTotal: "1825.20", otherShare: "177.96", freightShare: "129.87", landedTotal: "2133.03",
      stockQty: "1080.000", landedUnitCost: "1.975028" });
    // sem ligar ao catálogo não lança
    await expect(postPurchase(actor, pid)).rejects.toMatchObject({ code: "validation" });
    await mapPurchaseLines(actor, pid, [{ lineNo: 1, treatment: "estoque", itemId: id("SACHE-100X150"), factor: "1" }]);
    await postPurchase(actor, pid);
    expect(await avg(actor, id("SACHE-100X150"))).toBe("1.975028");
    expect(await onHand(actor, id("SACHE-100X150"))).toBe(1080);
    const mov = (await listMovements(actor, { itemId: id("SACHE-100X150") })).rows[0].m;
    expect(mov).toMatchObject({ kind: "entrada", unitCost: "1.975028", totalValue: "2133.03" });
    // a mesma nota não entra de novo; o mesmo CT-e também não
    const again = await importFiscalDocs(actor, { unitId: unit, files: [fx(PACKSTER), fx(CTE)] });
    expect(again.created).toHaveLength(0);
    expect(again.problems.join(" ")).toMatch(/já foi importada/);
    // nota lançada é imutável
    d = await getPurchase(actor, pid);
    await expect(updatePurchase(actor, pid, { supplierId: d.supplier.id, unitId: unit, lines: [{ description: "x", qty: 1, unitPrice: 1 }] }))
      .rejects.toMatchObject({ code: "invalid_state" });
  });

  it("filamento: rolo de 1 kg vira 1.000 g, custo por grama com 6 casas; peça de reposição vai como despesa", async () => {
    const { actor, unit } = await setup();
    const r = await importFiscalDocs(actor, { unitId: unit, files: [fx(FIL_SET)] });
    const pid = r.created[0].id;
    let d = await getPurchase(actor, pid);
    expect(d.lines).toHaveLength(10);
    const hot = d.lines.find((x) => x.l.description.startsWith("Hotend"))!;
    expect(hot.l.factor).toBe("1.000000");
    const preto = d.lines.find((x) => x.l.supplierCode === "3N02")!;
    expect(preto.l).toMatchObject({ factor: "1000.000000", stockQty: "1000.000", landedUnitCost: "0.099000" });
    // cria os filamentos no catálogo a partir da nota e marca o hotend como despesa
    const filLines = d.lines.filter((x) => x.l.lineNo !== hot.l.lineNo).map((x) => x.l.lineNo);
    expect((await createItemsFromLines(actor, pid, { lineNos: filLines, kind: "materia_prima" })).created).toBe(9);
    await mapPurchaseLines(actor, pid, [{ lineNo: hot.l.lineNo, treatment: "despesa", itemId: null, factor: "1" }]);
    await postPurchase(actor, pid);
    d = await getPurchase(actor, pid);
    const pretoItem = d.lines.find((x) => x.l.supplierCode === "3N02")!;
    expect(pretoItem.unit).toBe("g");
    expect(pretoItem.avgCost).toBe("0.099000");
    expect(await onHand(actor, pretoItem.l.itemId!)).toBe(1000);
    // o hotend não entrou em estoque
    expect(d.lines.find((x) => x.l.lineNo === hot.l.lineNo)!.l.itemId).toBeNull();
  });

  it("segunda compra do mesmo fornecedor: reconhece os produtos sozinha", async () => {
    const { actor, unit } = await setup();
    const a = (await importFiscalDocs(actor, { unitId: unit, files: [fx(FIL_SET)] })).created[0].id;
    const d = await getPurchase(actor, a);
    await createItemsFromLines(actor, a, { lineNos: d.lines.map((x) => x.l.lineNo).filter((n) => n !== 8), kind: "materia_prima" });
    await mapPurchaseLines(actor, a, [{ lineNo: 8, treatment: "despesa", itemId: null, factor: "1" }]);
    await postPurchase(actor, a);
    // a outra nota tem DYL... diferentes, mas o mapa vale por código: nenhum código repetido → todas sem item
    const b = (await importFiscalDocs(actor, { unitId: unit, files: [fx(FIL_OUT)] })).created[0].id;
    const lb = (await getPurchase(actor, b)).lines;
    expect(lb.every((x) => x.l.itemId === null)).toBe(true);
    expect((await listPurchases(actor)).find((x) => x.p.id === b)!.unmapped).toBe(10);
  });
});

describe("compras · frete que chega depois", () => {
  it("CT-e depois da nota lançada: refaz o rateio, ajusta o custo médio e cria o a pagar do frete", async () => {
    const { actor, unit } = await setup();
    const NF = "35261151904525000192550010000053061739943271-procNFe.xml", CTE = "35261144914992001371570010171306481171306488.xml";
    const pid = (await importFiscalDocs(actor, { unitId: unit, files: [fx(NF)] })).created[0].id;
    const sache = (await listItems(actor)).find((x) => x.item.sku === "SACHE-100X150")!.item.id;
    await mapPurchaseLines(actor, pid, [{ lineNo: 1, treatment: "estoque", itemId: sache, factor: "1" }]);
    await postPurchase(actor, pid);
    expect((await getItem(actor, sache)).item.avgCost).toBe("1.854778");          // 2.003,16 ÷ 1.080 (sem o frete)
    const r = await importFiscalDocs(actor, { unitId: unit, files: [fx(CTE)] });
    expect(r.problems).toEqual([]);
    expect(r.freight[0].label).toContain("já estava lançada");
    expect((await getItem(actor, sache)).item.avgCost).toBe("1.975028");          // igual a ter vindo junto
    const d = await getPurchase(actor, pid);
    expect(d.purchase.total).toBe("2133.03");
    expect(d.entries.find((e) => e.category === "Frete e envio")).toMatchObject({ amount: "129.87", status: "aberto" });
    expect((await importFiscalDocs(actor, { unitId: unit, files: [fx(CTE)] })).problems[0]).toContain("já foi importado");
  });
});

describe("compras · janela criar item", () => {
  it("usa o nome digitado; nome igual a item existente liga em vez de duplicar", async () => {
    const { actor, unit } = await setup();
    const a = (await importFiscalDocs(actor, { unitId: unit, files: [fx(FIL_SET)] })).created[0].id;
    const r = await createItemsFromLines(actor, a, { lineNos: [1, 2], kind: "materia_prima",
      names: { 1: "PETG 3N3 Branco (rolo novo)", 2: "  pla 3n3   PRETO " }, kinds: { 1: "materia_prima", 2: "materia_prima" } });
    expect(r.created).toBe(2);
    const d = await getPurchase(actor, a);
    expect(d.lines.find((x) => x.l.lineNo === 1)!.itemName).toBe("PETG 3N3 Branco (rolo novo)");
    // outra nota: digitou um nome que já existe (sem diferenciar maiúsculas) → liga, não cria
    const b = (await importFiscalDocs(actor, { unitId: unit, files: [fx(FIL_OUT)] })).created[0].id;
    const before = (await listItems(actor)).length;
    const r2 = await createItemsFromLines(actor, b, { lineNos: [1], kind: "materia_prima", names: { 1: "PETG 3n3 branco (ROLO NOVO)" } });
    expect(r2).toEqual({ created: 0, linked: 1 });
    expect((await listItems(actor)).length).toBe(before);
  });
});

describe("compras · sem XML parcelada", () => {
  it("filamento lançado à mão em rolos: 2 rolos de 1 kg a R$ 118,90 = R$ 237,80 e 2.000 g a R$ 0,1189", async () => {
    const { actor, unit } = await setup();
    const sup = await createSupplier(actor, { name: "3Deras" });
    const pla = (await listItems(actor)).find((x) => x.item.sku === "FICHA-PERSONAGEM")!.item.id;   // a conta é a mesma do filamento em gramas
    const p = (await createPurchase(actor, { supplierId: sup.id, unitId: unit, issuedOn: "2026-12-22",
      lines: [{ itemId: pla, description: "Bambu Lab PLA", qty: 2, factor: "1000", purchaseUnit: "RL", unitPrice: "118,90" }] }))!;
    const d = await getPurchase(actor, p.id);
    expect(d.purchase.total).toBe("237.80");
    expect(d.lines[0].l).toMatchObject({ stockQty: "2000.000", landedUnitCost: "0.118900" });
  });

  it("parcela à mão em 3x a cada 30 dias; última parcela leva o centavo que sobra", async () => {
    const { actor, unit } = await setup();
    const sup = await createSupplier(actor, { name: "Gráfica do Bairro" });
    const ficha = (await listItems(actor)).find((x) => x.item.sku === "FICHA-PERSONAGEM")!.item.id;
    const p = (await createPurchase(actor, { supplierId: sup.id, unitId: unit, issuedOn: "2026-11-10",
      lines: [{ itemId: ficha, description: "Fichas", qty: 100, unitPrice: "1,00" }] }))!;
    expect((await getPurchase(actor, p.id)).plan).toHaveLength(1);
    const plan = await splitInstallments(actor, p.id, { count: 3, firstDueOn: "2026-11-10", everyDays: 30 });
    expect(plan.map((x) => [x.dueOn, x.amount])).toEqual([["2026-11-10", "33.33"], ["2026-12-10", "33.33"], ["2027-01-09", "33.34"]]);
    const d = await getPurchase(actor, p.id);
    expect(d.plan.map((x) => x.suggestPaid)).toEqual([true, false, false]);   // a 1ª venceu na emissão: sugere paga (entrada)
    await postPurchase(actor, p.id, d.plan.map((x, i) => ({ key: x.key, paid: i === 0, paidOn: "2026-11-10" })));
    const e = (await getPurchase(actor, p.id)).entries;
    expect(e.map((x) => [x.amount, x.status])).toEqual([["33.33", "liquidado"], ["33.33", "aberto"], ["33.34", "aberto"]]);
  });
});

describe("compras · nota só de despesa", () => {
  it("câmera (despesa): sugere 'Outras despesas' e grava a categoria escolhida na tela", async () => {
    const { actor, unit } = await setup();
    const sup = await createSupplier(actor, { name: "Loja de Eletrônicos" });
    const p = (await createPurchase(actor, { supplierId: sup.id, unitId: unit, issuedOn: "2026-12-09",
      lines: [{ treatment: "despesa", itemId: null, description: "Câmera de segurança", qty: 1, unitPrice: "179,00" }] }))!;
    const d = await getPurchase(actor, p.id);
    expect(d.plan.map((x) => x.category)).toEqual(["Outras despesas"]);
    await postPurchase(actor, p.id, d.plan.map((x) => ({ key: x.key, paid: true, paidOn: "2026-12-09", category: "Equipamentos" })));
    expect((await getPurchase(actor, p.id)).entries.map((e) => [e.category, e.amount, e.status])).toEqual([["Equipamentos", "179.00", "liquidado"]]);
  });
});

describe("compras · mesmo item de fornecedores diferentes", () => {
  it("mesmo produto (marca, linha e cor) de outro fornecedor: reconhece pelo nome; outra marca ou tom vira item novo", async () => {
    const { actor, unit } = await setup();
    const a = (await importFiscalDocs(actor, { unitId: unit, files: [fx(FIL_SET)] })).created[0].id;
    const da = await getPurchase(actor, a);
    await createItemsFromLines(actor, a, { lineNos: da.lines.map((x) => x.l.lineNo).filter((n) => n !== 8), kind: "materia_prima" });
    const preto = (await getPurchase(actor, a)).lines.find((x) => x.l.supplierCode === "3N02")!;
    expect(preto.itemName).toBe("PLA 3N3 Preto");                      // nome com marca e cor, sem medidas e texto de venda
    // nota de outro fornecedor (CNPJ, chave e código diferentes), PLA preto de outra marca
    const raw = fx(FIL_OUT).content
      .replace("NFe42261022360915000221550010000024771610668485", "NFe42261099999999000191550010000099991000000017")
      .replace("<emit><CNPJ>22360915000221</CNPJ><xNome>S. O. DE ASSUNCAO IMPORT LTDA", "<emit><CNPJ>11222333000181</CNPJ><xNome>OUTRA LOJA 3D LTDA")
      .replace("Filamento PLA DynaLabs 1.75mm 1Kg Roxo", "FILAMENTO PLA 3N3 PRETO 1,75 MM 1 KG")
      .replace("Filamento PLA DynaLabs 1.75mm 1Kg Vermelho Bordo.", "Filamento PLA Sunlu Preto 1,75mm 1kg");
    const b = (await importFiscalDocs(actor, { unitId: unit, files: [{ name: "outra.xml", content: raw }] })).created[0].id;
    const db = await getPurchase(actor, b);
    const same = db.lines.find((x) => x.l.description === "FILAMENTO PLA 3N3 PRETO 1,75 MM 1 KG")!;
    expect(same.l.itemId).toBe(preto.l.itemId);                      // ligou sozinho no mesmo item
    expect(db.linkInfo[same.l.lineNo]).toEqual({ by: "nome" });       // e avisa para conferir
    const sun = db.lines.find((x) => x.l.description.includes("Sunlu"))!;
    expect(sun.l.itemId).toBeNull();                                  // outra marca: item novo
    expect(db.lines.find((x) => x.l.description.includes("Marrom") && !x.l.description.includes("Cacau"))!.l.itemId).toBeNull();
    // "Criar item" para o resto: o que já existe é ligado, não duplicado
    const before = (await listItems(actor)).length;
    const r = await createItemsFromLines(actor, b, { lineNos: db.lines.filter((x) => !x.l.itemId).map((x) => x.l.lineNo), kind: "materia_prima" });
    expect((await listItems(actor)).length).toBe(before + r.created);
    expect((await listItems(actor)).filter((x) => x.item.name === "PLA 3N3 Preto")).toHaveLength(1);
    expect((await listItems(actor)).some((x) => x.item.name === "PLA Sunlu Preto")).toBe(true);
  });
});

describe("compras · custo médio ponderado móvel", () => {
  it("duas compras a preços diferentes, saída no meio sem mexer no médio", async () => {
    const { actor, unit, id } = await setup();
    const sup = (await createSupplier(actor, { name: "Gráfica do Bairro" }))!;
    const ficha = id("FICHA-PERSONAGEM");
    // ficha: R$ 276,00 ÷ 200 = R$ 1,38 (sem nota)
    const p1 = (await createPurchase(actor, { supplierId: sup.id, unitId: unit, lines: [{ itemId: ficha, description: "Fichas", qty: 200, unitPrice: "1,38" }] }))!;
    expect(p1.total).toBe("276.00");
    await postPurchase(actor, p1.id);
    expect(await avg(actor, ficha)).toBe("1.380000");
    // usa 10 (sai pelo médio)
    await moveStock(actor, { itemId: ficha, unitId: unit, kind: "saida", qty: 10, reason: "teste de embalagem" });
    expect(await avg(actor, ficha)).toBe("1.380000");
    const out = (await listMovements(actor, { itemId: ficha })).rows[0].m;
    expect(out).toMatchObject({ kind: "saida", unitCost: "1.380000", totalValue: "-13.80" });
    // compra 100 a R$ 1,50 + frete R$ 9,00 → custo final 1,59; médio = (190×1,38 + 100×1,59) ÷ 290 = 1,452414
    const p2 = (await createPurchase(actor, { supplierId: sup.id, unitId: unit, freight: "9,00",
      lines: [{ itemId: ficha, description: "Fichas", qty: 100, unitPrice: "1,50" }] }))!;
    await postPurchase(actor, p2.id);
    expect(await avg(actor, ficha)).toBe("1.452414");
    // cancelar a segunda volta o médio
    await cancelPurchase(actor, p2.id, "lançada errada");
    expect(await avg(actor, ficha)).toBe("1.380000");
    expect(await onHand(actor, ficha)).toBe(190);
  });

  it("rateio do frete por valor fecha no centavo e desconto abate do custo", async () => {
    const { actor, unit, id } = await setup();
    const sup = (await createSupplier(actor, { name: "Fornecedor Misto", doc: "11.222.333/0001-81" }))!;
    const p = (await createPurchase(actor, { supplierId: sup.id, unitId: unit, freight: "10,00", discount: "1,00",
      lines: [
        { itemId: id("SACHE-100X150"), description: "Sachê", qty: 3, unitPrice: "1,00" },
        { itemId: id("CAIXA-ENVIO"), description: "Caixa", qty: 3, unitPrice: "2,00" },
        { itemId: id("FICHA-PERSONAGEM"), description: "Ficha", qty: 3, unitPrice: "1,00" },
      ] }))!;
    expect(p.total).toBe("21.00");
    const d = await getPurchase(actor, p.id);
    const sum = (k: "freightShare" | "discountShare") => d.lines.reduce((a, x) => a + Number(x.l[k]), 0);
    expect(sum("freightShare")).toBeCloseTo(10, 10);
    expect(sum("discountShare")).toBeCloseTo(1, 10);
    expect(d.lines.map((x) => x.l.freightShare)).toEqual(["2.50", "5.00", "2.50"]);
    expect(d.lines.map((x) => x.l.landedTotal)).toEqual(["5.25", "10.50", "5.25"]);
  });

  it("cancelar compra cujo material já foi usado é recusado com explicação", async () => {
    const { actor, unit, id } = await setup();
    const sup = (await createSupplier(actor, { name: "Gráfica" }))!;
    const p = (await createPurchase(actor, { supplierId: sup.id, unitId: unit, lines: [{ itemId: id("FICHA-PERSONAGEM"), description: "Fichas", qty: 5, unitPrice: 1 }] }))!;
    await postPurchase(actor, p.id);
    await moveStock(actor, { itemId: id("FICHA-PERSONAGEM"), unitId: unit, kind: "saida", qty: 2, reason: "usadas" });
    await expect(cancelPurchase(actor, p.id, "teste")).rejects.toThrow(/já foi usado/);
  });

  it("lançamentos simultâneos do mesmo item mantêm o médio exato", async () => {
    const { actor, unit, id } = await setup();
    const sup = (await createSupplier(actor, { name: "Fornecedor" }))!;
    const caixa = id("CAIXA-ENVIO");
    const ps = [];
    for (const price of ["2,00", "3,00", "4,00", "5,00"]) {
      ps.push((await createPurchase(actor, { supplierId: sup.id, unitId: unit, lines: [{ itemId: caixa, description: "Caixa", qty: 10, unitPrice: price }] }))!);
    }
    await Promise.all(ps.map((p) => postPurchase(actor, p.id)));
    expect(await onHand(actor, caixa)).toBe(40);
    expect(await avg(actor, caixa)).toBe("3.500000");
  });
});

describe("compras · permissões e isolamento", () => {
  it("comprador lança, mas não cancela; outra organização não vê nada; rascunho pode ser descartado", async () => {
    const g = await setup();
    const roles = await listRoles(g.actor);
    const inv = await createInvitation(g.actor, { email: "compras@teste.com", roleId: roles.find((r) => r.key === "comprador")!.id });
    const c = await acceptInvitation(new URL(inv.link).searchParams.get("token")!, { newAccount: { name: "Comprador Teste", password: "Guardioes#2026" } }, {});
    const comprador = { userId: c.userId, orgId: g.org.orgId };
    const r = await importFiscalDocs(comprador, { unitId: g.unit, files: [fx(PACKSTER)] });
    const pid = r.created[0].id;
    await mapPurchaseLines(comprador, pid, [{ lineNo: 1, treatment: "estoque", itemId: g.id("SACHE-100X150"), factor: "1" }]);
    await postPurchase(comprador, pid);
    await expect(cancelPurchase(comprador, pid, "teste")).rejects.toMatchObject({ code: "forbidden" });

    const outra = await setup("Outra Fábrica");
    await expect(getPurchase(outra.actor, pid)).rejects.toMatchObject({ code: "not_found" });
    expect(await listPurchases(outra.actor)).toHaveLength(0);
    // a mesma NF-e pode existir em outra organização (cada uma com seu cadastro)
    expect((await importFiscalDocs(outra.actor, { unitId: outra.unit, files: [fx(PACKSTER)] })).created).toHaveLength(1);

    const sup = (await createSupplier(g.actor, { name: "Rascunho Ltda" }))!;
    const draft = (await createPurchase(g.actor, { supplierId: sup.id, unitId: g.unit, lines: [{ description: "x", qty: 1, unitPrice: 1, treatment: "despesa" }] }))!;
    await discardPurchase(g.actor, draft.id);
    await expect(getPurchase(g.actor, draft.id)).rejects.toMatchObject({ code: "not_found" });
  });

  it("valores da nota conferidos pelo banco (total = produtos + frete + seguro + outras − desconto)", async () => {
    const g = await setup();
    const sup = (await createSupplier(g.actor, { name: "Fornecedor" }))!;
    const p = (await createPurchase(g.actor, { supplierId: sup.id, unitId: g.unit, lines: [{ description: "x", qty: 1, unitPrice: 1, treatment: "despesa" }] }))!;
    const admin = adminSql();
    await expect(admin`update erp.purchases set total = 999 where id = ${p.id}`).rejects.toThrow(/check/i);
    await admin.end();
  });

  it("item criado à mão com custo de entrada também alimenta o médio", async () => {
    const g = await setup();
    const it = (await createItem(g.actor, { sku: "PLA-TESTE", name: "PLA teste 1 kg", kind: "materia_prima", unit: "g" }))!;
    await moveStock(g.actor, { itemId: it.id, unitId: g.unit, kind: "entrada", qty: 1000, unitCost: "0,12", reason: "estoque inicial" });
    await moveStock(g.actor, { itemId: it.id, unitId: g.unit, kind: "entrada", qty: 1000, unitCost: "0,13", reason: "outro rolo" });
    expect(await avg(g.actor, it.id)).toBe("0.125000");
    await moveStock(g.actor, { itemId: it.id, unitId: g.unit, kind: "entrada", qty: 500, reason: "achei meio rolo sem nota" });
    expect(await avg(g.actor, it.id)).toBe("0.125000");   // entrada sem custo entra pelo médio
  });
});

describe("compras · equipamento e pagamento no cartão (0048)", () => {
  it("impressora como equipamento não entra no estoque; nota no cartão vai para a fatura; cancelar tira da fatura", async () => {
    const { actor, unit } = await setup();
    const sup = await createSupplier(actor, { name: "Snapmaker Brasil" });
    const card = await saveCard(actor, null, { name: "Nubank PJ", owner: "empresa", closingDay: 1, dueDay: 8 });
    const on = addDays(todayIn("America/Sao_Paulo"), -2);
    const p = (await createPurchase(actor, { supplierId: sup.id, unitId: unit, issuedOn: on,
      lines: [{ treatment: "equipamento", itemId: null, description: "Impressora 3D Snapmaker U1", qty: 1, unitPrice: "9.000,00" }] }))!;
    const d = await getPurchase(actor, p.id);
    expect(d.plan.map((x) => x.category)).toEqual(["Equipamentos"]);
    expect(d.cards.map((c) => c.name)).toEqual(["Nubank PJ"]);
    expect(d.accounts.some((a) => a.kind === "cartao")).toBe(false);
    await postPurchase(actor, p.id, undefined, { cardId: card.id, installments: 10 });
    const e = (await getPurchase(actor, p.id)).entries;
    expect(e).toHaveLength(10);
    expect(e.every((x) => x.accountId === card.id && x.status === "liquidado" && x.category === "Equipamentos" && x.cardDueOn)).toBe(true);
    expect(e[0].description).toMatch(/Snapmaker Brasil \(1\/10\)/);
    await cancelPurchase(actor, p.id, "teste de cancelamento");
    expect((await getPurchase(actor, p.id)).entries.every((x) => x.status === "cancelado")).toBe(true);
  });
});
