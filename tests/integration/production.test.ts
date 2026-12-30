import { beforeEach, describe, expect, it } from "vitest";
import { createItem, getItem, listItems } from "@/server/modules/catalog/catalog";
import { seedColecaoOrigem } from "@/server/modules/catalog/seed-origem";
import { listBalances, moveStock } from "@/server/modules/inventory/inventory";
import { getCompany, listCompanies } from "@/server/modules/organizations/organizations";
import {
  cancelPack, cancelPrint, createPrinter, hourlyCost, listPrinters, listProfiles, recordPack, recordPrint, saveParams, saveProfile, trayCost,
} from "@/server/modules/production/production";
import { parseMicro } from "@/server/lib/cost";
import { productionPlan } from "@/server/modules/production/plan";
import { createProductionOrder, getProductionOrder, listProductionOrders, setProductionOrderStatus } from "@/server/modules/production/op";
import { adjustPrint, laborHourFrom, productionOverview, recordLoss, deleteProfile, finishPrint, runningPrints, startPrint } from "@/server/modules/production/production";
import { listAudit } from "@/server/modules/audit/audit";
import { runAs } from "@/server/modules/access/context";
import { productionDashboard } from "@/server/modules/production/dashboard";
import { monthResult } from "@/server/modules/insights/finance-insights";
import { assembleBoxes, boxOverview, getBoxAssembly, undoBoxAssembly } from "@/server/modules/production/boxes";
import { todayIn } from "@/server/lib/dates";
import { createLot, createOrder } from "@/server/modules/sales/orders";
import { adminSql, makeOrg, resetDb } from "../helpers";

beforeEach(resetDb);

async function setup() {
  const o = await makeOrg("Guardiões");
  await seedColecaoOrigem(o.actor);
  const [company] = await listCompanies(o.actor);
  const { units } = await getCompany(o.actor, company.id);
  const unit = units[0].id;
  const pla = await createItem(o.actor, { sku: "PLA-PRETO", name: "PLA preto", kind: "materia_prima", unit: "g" });
  const all = await listItems(o.actor);
  const id = (sku: string) => all.find((r) => r.item.sku === sku)!.item.id;
  // filamento a R$ 117,872 o kg (R$ 55,40 por 470 g), sachê e ficha com custo de compra
  await moveStock(o.actor, { itemId: pla!.id, unitId: unit, kind: "entrada", qty: "1000", unitCost: "0.117872", reason: "Compra de 1 rolo" });
  await moveStock(o.actor, { itemId: id("SACHE-100X150"), unitId: unit, kind: "entrada", qty: "100", unitCost: "1.975028", reason: "Compra Packster" });
  await moveStock(o.actor, { itemId: id("FICHA-PERSONAGEM"), unitId: unit, kind: "entrada", qty: "100", unitCost: "1.38", reason: "Compra gráfica" });
  await saveParams(o.actor, { energyKwhPrice: "0,34", laborHourCost: "20" });
  const a1 = await createPrinter(o.actor, { name: "A1 #1", model: "Bambu Lab A1", unitId: unit, purchasePrice: "4.607,09", lifeHours: 3000, powerWatts: 200 });
  return { ...o, unit, id, pla: pla!.id, a1: a1!.id };
}
const onHand = async (actor: { userId: string; orgId: string }, itemId: string) =>
  Number((await listBalances(actor)).find((b) => b.itemId === itemId)?.onHand ?? 0);
const avg = async (actor: { userId: string; orgId: string }, itemId: string) => (await getItem(actor, itemId)).item.avgCost;

describe("custo por hora da impressora", () => {
  it("A1: R$ 4.607,09 ÷ 3.000 h + 200 W × R$ 0,34/kWh = R$ 1,603697/h (amortização só aqui)", () => {
    const c = hourlyCost({ purchasePrice: "4607.09", lifeHours: 3000, powerWatts: 200, maintenancePerHour: "0" }, "0.34");
    expect(c).toEqual({ amortization: 1_535_697n, energy: 68_000n, maintenance: 0n, total: 1_603_697n });
  });
  it("falha entra uma vez só: bandeja ÷ peças boas, sem linha de falha", () => {
    const t = trayCost({ grams: "470", filamentUnitCost: parseMicro("0.117872"), hours: "49", hourly: 1_603_697n, good: 38 });
    expect(t).toEqual({ filament: 5540n, machine: 7858n, total: 13398n, unit: 3_525_789n });
    expect(t.total).toBe(t.filament + t.machine);
  });
});

describe("produção · Ester (42 por bandeja, 49 h, 470 g, 38 boas)", () => {
  it("ficha técnica estima R$ 3,525789 por peça boa", async () => {
    const { actor, id, pla, a1 } = await setup();
    await saveProfile(actor, { itemId: id("ORI-11-ESTER"), filamentItemId: pla, printerId: a1, unitsPerTray: 42, trayGrams: "470", trayHours: "49", usualGood: 38 });
    const [p] = await listProfiles(actor);
    expect(p).toMatchObject({ sku: "ORI-11-ESTER", gramsPerPiece: "11.2", minutesPerPiece: 70, printerName: "A1 #1" });
    expect(p.estimate).toEqual({ filament: 5540n, machine: 7858n, total: 13398n, unit: 3_525_789n });
    const { printers } = await listPrinters(actor);
    expect(printers[0].cost.total).toBe(1_603_697n);
  });

  it("apontar bandeja, embalar e cancelar na ordem certa", async () => {
    const { actor, unit, id, pla, a1 } = await setup();
    const ester = id("ORI-11-ESTER");
    const job = await recordPrint(actor, { printerId: a1, itemId: ester, filamentItemId: pla, unitId: unit, printedOn: "2026-11-17",
      hours: "49", grams: "470", planned: 42, good: 38 });
    expect(job).toMatchObject({ number: 1, filamentCost: "55.40", machineCost: "78.58", totalCost: "133.98", unitCost: "3.525789",
      hourlyCost: "1.603697", filamentUnitCost: "0.117872" });
    expect(await onHand(actor, pla)).toBe(530);
    expect(await onHand(actor, ester)).toBe(38);
    expect(await avg(actor, ester)).toBe("3.525789");
    expect(await avg(actor, pla)).toBe("0.117872");          // saída não muda o médio

    // embalar: figuras precisam somar os pacotes
    await expect(recordPack(actor, { outputItemId: id("PACOTE-ORIGEM"), unitId: unit, packedOn: "2026-11-17", qty: 10,
      picks: [{ itemId: ester, qty: 9 }] })).rejects.toMatchObject({ code: "validation" });
    const pack = await recordPack(actor, { outputItemId: id("PACOTE-ORIGEM"), unitId: unit, packedOn: "2026-11-17", qty: 10, minutes: "30",
      picks: [{ itemId: ester, qty: 10 }] });
    // sachê 19,75 + ficha 13,80 + Ester 35,26 = 68,81; mão de obra 30 min × R$ 20/h = 10,00
    expect(pack).toMatchObject({ materialsCost: "68.81", laborCost: "10.00", totalCost: "78.81", unitCost: "7.881000" });
    expect(await onHand(actor, id("PACOTE-ORIGEM"))).toBe(10);
    expect(await onHand(actor, id("SACHE-100X150"))).toBe(90);
    expect(await onHand(actor, ester)).toBe(28);

    // a bandeja não cancela enquanto as figuras estiverem dentro de pacotes… (só 28 de 38 em estoque)
    await expect(cancelPrint(actor, job.id, "teste")).rejects.toMatchObject({ code: "invalid_state" });
    await cancelPack(actor, pack.id, "embalei errado");
    expect(await onHand(actor, id("PACOTE-ORIGEM"))).toBe(0);
    expect(await onHand(actor, ester)).toBe(38);
    expect(await onHand(actor, id("FICHA-PERSONAGEM"))).toBe(100);
    // …depois de desfazer a embalagem, cancela e o filamento volta
    await cancelPrint(actor, job.id, "bandeja lançada em dobro");
    expect(await onHand(actor, ester)).toBe(0);
    expect(await onHand(actor, pla)).toBe(1000);
    expect(await avg(actor, pla)).toBe("0.117872");
    await expect(cancelPrint(actor, job.id, "de novo")).rejects.toMatchObject({ code: "invalid_state" });
  });

  it("perda no acabamento: figura pronta sai do estoque pelo custo, com motivo, e aparece no mês", async () => {
    const { actor, unit, id, pla, a1 } = await setup();
    const ester = id("ORI-11-ESTER");
    await recordPrint(actor, { printerId: a1, itemId: ester, filamentItemId: pla, unitId: unit, printedOn: todayIn("America/Sao_Paulo"),
      hours: "49", grams: "470", planned: 42, good: 38 });
    const L = (x: Partial<Parameters<typeof recordLoss>[1]>) => recordLoss(actor, { stage: "acabamento", itemId: ester, unitId: unit, qty: 2, reason: "Caiu e quebrou", ...x });
    await expect(L({ reason: "" })).rejects.toMatchObject({ code: "validation" });
    await expect(L({ reason: "Queimou na seladora" })).rejects.toMatchObject({ code: "validation" });   // motivo da embalagem não vale no acabamento
    await expect(L({ itemId: id("SACHE-100X150") })).rejects.toMatchObject({ code: "validation" });       // no acabamento só figura
    await expect(L({ qty: 40 })).rejects.toThrow(/Não há 40/);
    const m = await L({ reason: "Quebrou ao tirar o suporte", notes: "braço" });
    expect(m).toMatchObject({ kind: "saida", qty: "-2.000", refType: "acabamento", reason: "Perda na limpeza/acabamento: Quebrou ao tirar o suporte (braço)" });
    expect(await onHand(actor, ester)).toBe(36);
    expect(await avg(actor, ester)).toBe("3.525789");        // perda não muda o custo médio das que ficaram
    const ov = await productionOverview(actor);
    expect(ov.month).toMatchObject({ good: 38, finishing_lost: 2, finishing_lost_value: "7.05" });
    // embalagem: sachê queimado na seladora sai pelo custo dele; figura não vale aqui
    await expect(L({ stage: "embalagem", reason: "Queimou na seladora" })).rejects.toMatchObject({ code: "validation" });
    const s = await L({ stage: "embalagem", itemId: id("SACHE-100X150"), qty: 3, reason: "Queimou na seladora" });
    expect(s).toMatchObject({ refType: "perda_embalagem", reason: "Perda na embalagem: Queimou na seladora" });
    expect(await onHand(actor, id("SACHE-100X150"))).toBe(97);
    expect((await productionOverview(actor)).month.packing_lost_value).toBe("5.93");
  });

  it("bandeja toda perdida: filamento sai, nada entra, custo fica registrado", async () => {
    const { actor, unit, id, pla, a1 } = await setup();
    const job = await recordPrint(actor, { printerId: a1, itemId: id("ORI-05-DAVI"), filamentItemId: pla, unitId: unit, printedOn: "2026-11-17",
      hours: "2", grams: "30", planned: 10, good: 0 });
    expect(job).toMatchObject({ unitCost: null, totalCost: "6.75" });   // 30 g × 0,117872 = 3,54 + 2 h × 1,603697 = 3,21
    expect(await onHand(actor, id("ORI-05-DAVI"))).toBe(0);
    expect(await onHand(actor, pla)).toBe(970);
  });

  it("bandeja multicor: cada filamento sai do seu estoque com o seu custo; cancelar devolve cada um", async () => {
    const { actor, unit, id, pla, a1 } = await setup();
    const azul = (await createItem(actor, { sku: "PLA-AZUL", name: "PLA 3N3 Azul Celeste", kind: "materia_prima", unit: "g" }))!.id;
    await moveStock(actor, { itemId: azul, unitId: unit, kind: "entrada", qty: "1000", unitCost: "0.099", reason: "Compra" });
    const daniel = id("ORI-09-DANIEL");
    const j = await recordPrint(actor, { printerId: a1, itemId: daniel, unitId: unit, printedOn: "2026-11-18", hours: "10", planned: 10, good: 10,
      filaments: [{ itemId: pla, grams: "100" }, { itemId: azul, grams: "40" }, { itemId: pla, grams: "10" }] });   // linha repetida soma
    expect(j).toMatchObject({ grams: "150.000", filamentItemId: pla, filamentCost: "16.93" });   // 110 g × 0,117872 = 12,97 + 40 g × 0,099 = 3,96
    expect([await onHand(actor, pla), await onHand(actor, azul)]).toEqual([890, 960]);
    await cancelPrint(actor, j.id, "lancei errado");
    expect([await onHand(actor, pla), await onHand(actor, azul)]).toEqual([1000, 1000]);
    await expect(recordPrint(actor, { printerId: a1, itemId: daniel, unitId: unit, printedOn: "2026-11-18", hours: "1", planned: 1, good: 1,
      filaments: [{ itemId: azul, grams: "0" }] })).rejects.toMatchObject({ code: "validation" });
  });

  it("teste/protótipo: filamento sai, nenhuma peça entra, não mexe no custo do produto; cancelar devolve o filamento", async () => {
    const { actor, unit, id, pla, a1 } = await setup();
    const daniel = id("ORI-05-DAVI");
    const before = await avg(actor, daniel);
    await expect(recordPrint(actor, { purpose: "teste", printerId: a1, filamentItemId: pla, unitId: unit, printedOn: "2026-11-17",
      hours: "3", grams: "60", planned: 6, good: 0 })).rejects.toMatchObject({ code: "validation" });   // sem dizer o que testou
    const t = await recordPrint(actor, { purpose: "teste", testLabel: "Plaquinha Guardião Fundador v1", printerId: a1, filamentItemId: pla,
      unitId: unit, printedOn: "2026-11-17", hours: "3", grams: "60", planned: 6, good: 0, notes: "suporte soltou" });
    expect(t).toMatchObject({ purpose: "teste", itemId: null, unitCost: null, good: 0 });
    const t2 = await recordPrint(actor, { purpose: "teste", testLabel: "Plaquinha v2", itemId: daniel, printerId: a1, filamentItemId: pla,
      unitId: unit, printedOn: "2026-11-18", hours: "0.5", grams: "10", planned: 1, good: 1 });
    expect(t2.unitCost).toBeNull();
    expect(await onHand(actor, pla)).toBe(930);
    expect(await onHand(actor, daniel)).toBe(0);              // peça de teste não vai para o estoque de venda
    expect(await avg(actor, daniel)).toBe(before);
    await cancelPrint(actor, t2.id, "lançado errado");
    expect(await onHand(actor, pla)).toBe(940);
    // produção normal continua exigindo a peça
    await expect(recordPrint(actor, { printerId: a1, filamentItemId: pla, unitId: unit, printedOn: "2026-11-18", hours: "1", grams: "10", planned: 1, good: 1 }))
      .rejects.toMatchObject({ code: "validation" });
  });

  it("isolamento: outra organização não vê nem usa as impressoras", async () => {
    const a = await setup();
    const b = await makeOrg("Outra fábrica");
    expect((await listPrinters(b.actor)).printers).toHaveLength(0);
    await expect(recordPrint(b.actor, { printerId: a.a1, itemId: a.id("ORI-11-ESTER"), filamentItemId: a.pla, unitId: a.unit,
      printedOn: "2026-11-17", hours: "1", grams: "1", planned: 1, good: 1 })).rejects.toMatchObject({ code: "validation" });
    const sql = adminSql();
    const [r] = await sql`select count(*)::int as n from erp.print_jobs`;
    expect(r.n).toBe(0);
  });
});

describe("montar caixas de 15", () => {
  it("contagem global e contínua; guarda o plano; só desfaz a última", async () => {
    const { actor } = await setup();
    expect((await boxOverview(actor)).next).toBe(1);
    const a = await assembleBoxes(actor, { count: 13 });
    expect(a).toMatchObject({ firstNo: 1, boxCount: 13, last: 13 });
    const b = await assembleBoxes(actor, { count: 2 });
    expect(b).toMatchObject({ firstNo: 14, last: 15 });
    const g = await getBoxAssembly(actor, a.id);
    expect(g.plan.packs).toBe(195);
    expect(g.plan.kinds).toEqual({ padrao: 11, mitica: 2, reluzente: 0 });
    expect(g.isLast).toBe(false);
    await expect(undoBoxAssembly(actor, a.id)).rejects.toMatchObject({ code: "invalid_state" });
    await undoBoxAssembly(actor, b.id);
    expect((await boxOverview(actor)).next).toBe(14);
    await expect(assembleBoxes(actor, { count: 0 })).rejects.toMatchObject({ code: "validation" });
  });
});

describe("mão de obra nos parâmetros", () => {
  it("salário + encargos ÷ horas vira a hora; sem salário vale a hora informada; tempos de limpeza e embalagem", async () => {
    const { actor } = await setup();
    expect(laborHourFrom(2500, 36.4, 176)).toBe(19.38);
    let p = await saveParams(actor, { energyKwhPrice: "0,90", laborSalary: "2.500,00", laborChargesPct: "36,4", laborHoursMonth: "176", cleanMinutes: "2", packMinutes: "1" });
    expect(p).toMatchObject({ laborHourCost: "19.38", laborSalary: "2500.00", cleanMinutes: "2.00", packMinutes: "1.00" });
    p = await saveParams(actor, { energyKwhPrice: "0,90", laborSalary: "2.500", laborChargesPct: "36,4", laborHoursMonth: "176" });
    expect(p.laborSalary).toBe("2500.00");                 // "2.500" é dois mil e quinhentos
    p = await saveParams(actor, { energyKwhPrice: "0,90", laborSalary: "", laborHourCost: "25" });
    expect(p).toMatchObject({ laborHourCost: "25.00", laborSalary: null, cleanMinutes: "2.00" });   // tempos ficam como estavam
    await expect(saveParams(actor, { energyKwhPrice: "0,90", laborSalary: "2500", laborHoursMonth: "0" })).rejects.toMatchObject({ code: "validation" });
  });
});

describe("o que produzir (plano)", () => {
  it("pedido pago vira: imprimir o que falta (menor estoque primeiro), embalar e comprar", async () => {
    const { actor, unit, id, pla, a1 } = await setup();
    const noe = id("ORI-01-NOE"), ester = id("ORI-11-ESTER");
    for (const f of [noe, ester]) await saveProfile(actor, { itemId: f, filamentItemId: pla, printerId: a1, unitsPerTray: 42, trayGrams: "470", trayHours: "49", usualGood: 38 });
    await recordPrint(actor, { printerId: a1, itemId: ester, filamentItemId: pla, unitId: unit, printedOn: "2026-11-17", hours: "2", grams: "20", planned: 2, good: 2 });
    expect((await productionPlan(actor)).orders).toBe(0);

    const lot = await createLot(actor, { name: "Lote Fundador", capacity: 200 } as never);
    await createOrder(actor, { customerName: "Ana", kind: "pre_venda", channel: "manual", unitId: unit, lines: [{ itemId: id("KIT-1"), qty: 5 }], lotId: lot.id,
      payment: { paymentMethod: "pix", paidOn: "2026-11-20" } } as never);
    const plan = await productionPlan(actor);
    expect(plan.orders).toBe(1);
    expect(plan.packs).toEqual([expect.objectContaining({ sku: "PACOTE-ORIGEM", needed: 5, free: 0, missing: 5 })]);
    expect(plan.freeFigures).toBe(2);
    expect(plan.print.map((p) => [p.sku, p.qty, p.trays, p.hours, p.grams])).toEqual([["ORI-01-NOE", 3, 1, 49, 470]]);
    expect(plan.totals).toMatchObject({ packsToMake: 5, figuresToPrint: 3, trays: 1, hours: 49 });
    expect(plan.materials.every((m) => m.missing === 0)).toBe(true);
    expect(plan.filament[0]).toMatchObject({ grams: 470, missing: 0 });
    expect(plan.days).toBe(5);   // 49 h ÷ (1 impressora × 12 h/dia)
  });
});

describe("ficha multicor, opção B e ordem de produção", () => {
  async function pedro() {
    const o = await setup();
    const mk = async (sku: string, name: string, qty: string) => {
      const it = (await createItem(o.actor, { sku, name, kind: "materia_prima", unit: "g" }))!.id;
      if (qty !== "0") await moveStock(o.actor, { itemId: it, unitId: o.unit, kind: "entrada", qty, unitCost: "0.1", reason: "Compra" });
      return it;
    };
    const azul = await mk("PLA-AZUL", "PLA+ Matte Azul", "1000");
    const skin = await mk("PLA-SKIN", "PLA Skin 162", "0");          // principal sem estoque
    const osso = await mk("PLA-OSSO", "PLA 3N3 Osso", "1000");         // opção B do Skin
    const item = o.id("ORI-01-NOE");
    await saveProfile(o.actor, { itemId: item, printerId: o.a1, unitsPerTray: 22, trayHours: "20", usualGood: 19, filaments: [
      { itemId: o.pla, grams: "150", color: "Marrom · cabelo" }, { itemId: azul, grams: "55", color: "Azul · roupa" },
      { itemId: skin, grams: "49", color: "Pele", altItemId: osso }, { itemId: o.pla, grams: "10" }] });
    return { ...o, azul, skin, osso, item };
  }

  it("salva todas as cores na ordem, soma repetidas, principal = a mais pesada, e guarda a opção B", async () => {
    const { actor, pla, skin, osso } = await pedro();
    const [p] = await listProfiles(actor);
    expect(p.colors.map((c) => [c.filamentItemId, Number(c.grams), c.color, c.altFilamentItemId ?? null])).toEqual([
      [pla, 160, "Marrom · cabelo", null], [expect.any(String), 55, "Azul · roupa", null], [skin, 49, "Pele", osso]]);
    expect(p.colors[2].altName).toBe("PLA 3N3 Osso");
    expect(Number(p.trayGrams)).toBe(264);
    expect(p.filamentItemId).toBe(pla);
  });

  it("OP leva a ficha do momento, diz o que carregar e manda usar a B quando falta o principal", async () => {
    const { actor, unit, a1, item, skin, osso, pla } = await pedro();
    await expect(createProductionOrder(actor, { itemId: (await createItem(actor, { sku: "X-1", name: "Sem ficha", kind: "produto", unit: "un" }))!.id, trays: 1 }))
      .rejects.toMatchObject({ code: "invalid_state" });
    const op = await createProductionOrder(actor, { itemId: item, trays: 2, dueOn: "2026-12-10" });
    expect(op).toMatchObject({ number: 1, trays: 2, qtyPlanned: 38, status: "aberta" });
    const sheet = await getProductionOrder(actor, op.id);
    expect(sheet.colors.map((c) => [c.slot, c.perTray, c.total, c.useAlt, c.missing])).toEqual([[1, 160, 320, false, 0], [2, 55, 110, false, 0], [3, 49, 98, true, 0]]);
    expect(sheet.colors[2].alt?.name).toBe("PLA 3N3 Osso");
    // ficha muda depois: a OP continua com o que foi emitido
    await saveProfile(actor, { itemId: item, printerId: a1, unitsPerTray: 22, trayHours: "20", filaments: [{ itemId: pla, grams: "300" }] });
    expect((await getProductionOrder(actor, op.id)).colors).toHaveLength(3);

    // apontar bandeja com a OP: em produção; 2ª bandeja: concluída; cancelar uma: volta a em produção
    const j1 = await recordPrint(actor, { printerId: a1, itemId: item, unitId: unit, printedOn: "2026-11-25", hours: "20", planned: 22, good: 19, productionOrderId: op.id,
      filaments: [{ itemId: pla, grams: "160" }, { itemId: osso, grams: "49" }] });
    expect((await listProductionOrders(actor, { open: true }))[0]).toMatchObject({ op: { status: "em_producao" }, done: { trays: 1, good: 19 } });
    await recordPrint(actor, { printerId: a1, itemId: item, unitId: unit, printedOn: "2026-11-26", hours: "20", planned: 22, good: 20, productionOrderId: op.id,
      filaments: [{ itemId: pla, grams: "160" }] });
    expect((await listProductionOrders(actor, { open: true }))).toHaveLength(0);
    await cancelPrint(actor, j1.id, "errado");
    expect((await listProductionOrders(actor))[0].op.status).toBe("em_producao");
    // OP de outro item não aceita a bandeja
    await expect(recordPrint(actor, { printerId: a1, itemId: (await listItems(actor)).find((r) => r.item.sku === "ORI-11-ESTER")!.item.id, unitId: unit,
      printedOn: "2026-11-26", hours: "1", planned: 1, good: 1, productionOrderId: op.id, filaments: [{ itemId: pla, grams: "1" }] })).rejects.toBeTruthy();
    await setProductionOrderStatus(actor, op.id, "cancelada");
    expect((await listProductionOrders(actor))[0].op.status).toBe("cancelada");
    void skin;
  });

  it("plano desconta o que já está em OP aberta", async () => {
    const { actor, unit, id, item } = await pedro();
    const lot = await createLot(actor, { name: "Lote", capacity: 200 } as never);
    await createOrder(actor, { customerName: "Ana", kind: "pre_venda", channel: "manual", unitId: unit, lines: [{ itemId: id("KIT-1"), qty: 5 }], lotId: lot.id,
      payment: { paymentMethod: "pix", paidOn: "2026-11-20" } } as never);
    const before = (await productionPlan(actor)).print.find((p) => p.id === item)!;
    expect(before).toMatchObject({ qty: 5, covered: 0, toOp: 5, trays: 1 });
    await createProductionOrder(actor, { itemId: item, trays: 1 });
    const after = await productionPlan(actor);
    expect(after.print.find((p) => p.id === item)).toMatchObject({ qty: 5, covered: 5, toOp: 0, trays: 0, opTrays: 1, allTrays: 1 });
    expect(after.totals).toMatchObject({ newTrays: 0, trays: 1 });
    // Skin sem estoque, coberto pela opção B: não vira compra
    expect(after.filament.find((f) => f.name === "PLA Skin 162")).toMatchObject({ missing: 0, useAlt: "PLA 3N3 Osso" });
  });
});

describe("ficha técnica por máquina (A1 com AMS e U1 de 4 bicos)", () => {
  it("cada máquina tem a sua ficha; a padrão vai para o PCP; a OP usa a da máquina escolhida", async () => {
    const o = await setup();
    const u1 = (await createPrinter(o.actor, { name: "U1 #1", model: "Snapmaker U1", unitId: o.unit, purchasePrice: "11.146,40", lifeHours: 6000, powerWatts: 250 }))!.id;
    const item = o.id("ORI-04-SANSAO");
    await saveProfile(o.actor, { itemId: item, printerId: o.a1, unitsPerTray: 9, trayHours: "13.58", usualGood: 8, filaments: [{ itemId: o.pla, grams: "180.69" }] });
    await saveProfile(o.actor, { itemId: item, printerId: u1, unitsPerTray: 9, trayHours: "12", usualGood: 8, filaments: [{ itemId: o.pla, grams: "127.51" }] });
    let ps = (await listProfiles(o.actor)).filter((p) => p.itemId === item);
    expect(ps.map((p) => [p.printerName, p.trayGrams, p.isDefault])).toEqual([["A1 #1", "180.690", true], ["U1 #1", "127.510", false]]);
    // salvar de novo na mesma máquina edita, não duplica
    await saveProfile(o.actor, { itemId: item, printerId: u1, unitsPerTray: 9, trayHours: "12", usualGood: 9, filaments: [{ itemId: o.pla, grams: "127.51" }] });
    expect((await listProfiles(o.actor)).filter((p) => p.itemId === item)).toHaveLength(2);
    // editar pelo id não pode cair numa máquina que já tem ficha
    const u1p = ps.find((p) => p.printerName === "U1 #1")!;
    await expect(saveProfile(o.actor, { id: u1p.id, itemId: item, printerId: o.a1, unitsPerTray: 9, trayHours: "12", filaments: [{ itemId: o.pla, grams: "1" }] }))
      .rejects.toMatchObject({ code: "validation" });

    // OP na U1 leva a ficha da U1; sem máquina, a padrão
    const opU = await createProductionOrder(o.actor, { itemId: item, trays: 1, printerId: u1 });
    expect(opU.snapshot).toMatchObject({ printerName: "U1 #1", trayGrams: "127.510", usualGood: 9 });
    expect((await getProductionOrder(o.actor, opU.id)).colors[0].perTray).toBe(127.51);
    const opD = await createProductionOrder(o.actor, { itemId: item, trays: 1 });
    expect(opD.snapshot).toMatchObject({ printerName: "A1 #1", trayGrams: "180.690" });

    // a U1 vira a padrão: só uma padrão por peça
    await saveProfile(o.actor, { id: u1p.id, isDefault: true, itemId: item, printerId: u1, unitsPerTray: 9, trayHours: "12", usualGood: 9, filaments: [{ itemId: o.pla, grams: "127.51" }] });
    ps = (await listProfiles(o.actor)).filter((p) => p.itemId === item);
    expect(ps.filter((p) => p.isDefault).map((p) => p.printerName)).toEqual(["U1 #1"]);
    // excluir a padrão promove a outra
    await deleteProfile(o.actor, u1p.id);
    ps = (await listProfiles(o.actor)).filter((p) => p.itemId === item);
    expect(ps.map((p) => [p.printerName, p.isDefault])).toEqual([["A1 #1", true]]);
  });
});

describe("iniciar e finalizar bandeja, OP por peças, perdas e dashboard", () => {
  it("falha no meio não vira estoque, entra como perda e a OP continua aberta até as peças boas", async () => {
    const o = await setup();
    const today = todayIn("America/Sao_Paulo");
    const item = o.id("ORI-04-SANSAO");
    await saveProfile(o.actor, { itemId: item, printerId: o.a1, unitsPerTray: 9, trayHours: "13.58", usualGood: 9, filaments: [{ itemId: o.pla, grams: "180.69" }] });
    // OP manual: 10 peças → 2 bandejas
    const op = await createProductionOrder(o.actor, { itemId: item, pieces: 10 });
    expect(op).toMatchObject({ trays: 2, qtyPlanned: 10 });
    const start = (planned: number, h: string, g: string) => startPrint(o.actor, { printerId: o.a1, itemId: item, unitId: o.unit, planned, plannedHours: h,
      filaments: [{ itemId: o.pla, grams: g }], productionOrderId: op.id });

    // 1ª bandeja: começa (nada sai do estoque) e falha com 3 h
    const j1 = await start(9, "13.58", "180.69");
    expect(j1.status).toBe("imprimindo");
    expect(await onHand(o.actor, o.pla)).toBe(1000);
    expect((await getProductionOrder(o.actor, op.id)).op.status).toBe("em_producao");
    await expect(start(9, "13.58", "180.69")).rejects.toThrow(/já está imprimindo/);   // uma por máquina
    expect(await runningPrints(o.actor)).toHaveLength(1);
    await expect(finishPrint(o.actor, { id: j1.id, outcome: "falha", good: 0, hours: "3", filaments: [{ itemId: o.pla, grams: "40" }], finishedOn: today }))
      .rejects.toMatchObject({ code: "validation" });   // motivo obrigatório
    await finishPrint(o.actor, { id: j1.id, outcome: "falha", good: 5, hours: "3", filaments: [{ itemId: o.pla, grams: "40" }], failureReason: "Descolou da mesa", finishedOn: today });
    expect(await onHand(o.actor, o.pla)).toBe(960);
    expect(await onHand(o.actor, item)).toBe(0);
    let g = await getProductionOrder(o.actor, op.id);
    expect(g.op.status).toBe("em_producao");
    expect(g.remaining).toBe(2);

    // 2ª: ok, 14 h em vez de 13,58
    const j2 = await start(9, "13.58", "180.69");
    await expect(finishPrint(o.actor, { id: j2.id, outcome: "ok", good: 8, hours: "14", filaments: [{ itemId: o.pla, grams: "180.69" }], finishedOn: today }))
      .rejects.toMatchObject({ code: "validation" });   // "ok" é tudo bom; 8 de 9 é parcial
    await finishPrint(o.actor, { id: j2.id, outcome: "ok", good: 9, hours: "14", filaments: [{ itemId: o.pla, grams: "180.69" }], finishedOn: today });
    expect(await onHand(o.actor, item)).toBe(9);
    g = await getProductionOrder(o.actor, op.id);
    expect(g.op.status).toBe("em_producao");
    expect(g.remaining).toBe(1);

    // 3ª: 2 peças, 1 sai com defeito → parcial; fecha a OP (10 boas)
    const j3 = await start(2, "4", "40");
    await expect(finishPrint(o.actor, { id: j3.id, outcome: "parcial", good: 1, hours: "4", filaments: [{ itemId: o.pla, grams: "40" }], finishedOn: today }))
      .rejects.toMatchObject({ code: "validation" });
    await finishPrint(o.actor, { id: j3.id, outcome: "parcial", good: 1, hours: "4", filaments: [{ itemId: o.pla, grams: "40" }], failureReason: "Defeito de acabamento", finishedOn: today });
    expect((await getProductionOrder(o.actor, op.id)).op.status).toBe("concluida");

    // bandeja iniciada por engano: cancelar não mexe no estoque
    const j4 = await startPrint(o.actor, { purpose: "teste", testLabel: "Teste de cor", printerId: o.a1, unitId: o.unit, planned: 1, plannedHours: "1", filaments: [{ itemId: o.pla, grams: "10" }] });
    const before = await onHand(o.actor, o.pla);
    await cancelPrint(o.actor, j4.id, "lancei errado");
    expect(await onHand(o.actor, o.pla)).toBe(before);
    expect(await runningPrints(o.actor)).toHaveLength(0);

    // dashboard
    const d = await productionDashboard(o.actor, "90d");
    expect(d.kpi).toMatchObject({ trays: 3, planned: 20, good: 10, lost: 10, lostTrays: 1 });
    expect(d.kpi.failPct).toBeCloseTo(0.5, 5);
    expect(d.kpi.hoursDev).toBeCloseTo((14 / 13.58 - 1 + 0) / 2, 4);
    expect(d.reasons.map((r) => [r.reason, r.pieces])).toEqual(expect.arrayContaining([["Descolou da mesa", 9], ["Defeito de acabamento", 1]]));
    expect(d.reasons[0].reason).toBe("Descolou da mesa");   // custou mais
    expect(d.printers.find((p) => p.id === o.a1)).toMatchObject({ trays: 3, good: 10 });

    // a bandeja perdida inteira entra no resultado do mês como perda
    const { cur } = await monthResult(o.actor);
    const loss = cur.fixedCats.find((c) => c.category.startsWith("Perdas de produção"));
    expect(loss && loss.v > 0n).toBe(true);
  });
});

describe("ajustar bandeja já lançada", () => {
  it("refaz estoque e custo na mesma bandeja e grava o antes → depois na auditoria", async () => {
    const o = await setup();
    const today = todayIn("America/Sao_Paulo");
    const item = o.id("ORI-04-SANSAO");
    const u1 = await createPrinter(o.actor, { name: "Snapmaker U1", model: "U1", unitId: o.unit, purchasePrice: "11.146,40", lifeHours: 6000, powerWatts: 250 });
    const bege = await createItem(o.actor, { sku: "PLA-BEGE", name: "PLA bege", kind: "materia_prima", unit: "g" });
    await moveStock(o.actor, { itemId: bege!.id, unitId: o.unit, kind: "entrada", qty: "500", unitCost: "0.15", reason: "Compra" });
    // lançou na U1 com os números da A1
    const j = await recordPrint(o.actor, { printerId: u1!.id, itemId: item, unitId: o.unit, printedOn: today, hours: "13.58", planned: 9, good: 9,
      filaments: [{ itemId: o.pla, grams: "181" }] });
    expect(await onHand(o.actor, o.pla)).toBe(819);
    await expect(adjustPrint(o.actor, { id: j.id, reason: "x", printerId: u1!.id, unitId: o.unit, printedOn: today, hours: "12", planned: 9, good: 9,
      filaments: [{ itemId: o.pla, grams: "100" }] })).rejects.toMatchObject({ code: "validation" });   // motivo obrigatório
    await expect(adjustPrint(o.actor, { id: j.id, reason: "teste", printerId: u1!.id, unitId: o.unit, printedOn: today, hours: "12", planned: 9, good: 8,
      filaments: [{ itemId: o.pla, grams: "100" }] })).rejects.toMatchObject({ code: "validation" });   // perdeu peça: precisa do motivo
    const adj = await adjustPrint(o.actor, { id: j.id, reason: "lancei as gramas da A1", printerId: u1!.id, unitId: o.unit, printedOn: today, hours: "12",
      planned: 9, good: 8, failureReason: "Defeito de acabamento", filaments: [{ itemId: o.pla, grams: "100" }, { itemId: bege!.id, grams: "27.51" }] });
    expect(adj).toMatchObject({ id: j.id, number: j.number, status: "lancado", good: 8, hours: "12.000", grams: "127.510", outcome: "parcial" });
    expect(await onHand(o.actor, o.pla)).toBe(900);
    expect(await onHand(o.actor, bege!.id)).toBeCloseTo(472.49, 2);
    expect(await onHand(o.actor, item)).toBe(8);
    expect(Number(adj.totalCost)).toBeLessThan(Number(j.totalCost));

    const log = await runAs(o.actor, "audit.read", (tx) => listAudit(tx, { entityId: j.id, actorUserId: o.actor.userId }));
    const a = log.rows.find((r) => r.action === "print_job.adjusted")!;
    expect(a.data.motivo).toBe("lancei as gramas da A1");
    const m = a.data.mudancas as Record<string, { antes: unknown; depois: unknown }>;
    expect(m.boas).toEqual({ antes: 9, depois: 8 });
    expect(m.horas).toEqual({ antes: 13.58, depois: 12 });
    expect(m.filamento.depois).toEqual(["PLA bege: 27.51 g", "PLA preto: 100 g"]);
    expect(m.maquina).toBeUndefined();   // não mudou
    expect(log.rows.map((r) => r.action)).toEqual(["print_job.adjusted", "print_job.recorded"]);
    const prod = await runAs(o.actor, "audit.read", (tx) => listAudit(tx, { entityTypes: ["print_job"], from: today, to: today }));
    expect(prod.rows).toHaveLength(2);

    // bandeja cancelada não se ajusta
    await cancelPrint(o.actor, j.id, "teste de cancelamento");
    expect(await onHand(o.actor, o.pla)).toBe(1000);
    await expect(adjustPrint(o.actor, { id: j.id, reason: "depois", printerId: u1!.id, unitId: o.unit, printedOn: today, hours: "12", planned: 9, good: 9,
      filaments: [{ itemId: o.pla, grams: "100" }] })).rejects.toMatchObject({ code: "invalid_state" });
  });
});

describe("esteira: OP automática e sugestão da próxima bandeja", () => {
  it("iniciar sem OP cria uma OP só da bandeja, que fecha ao finalizar; com OP aberta da peça, usa a dela", async () => {
    const o = await setup();
    const item = o.id("ORI-14-PEDRO");
    await saveProfile(o.actor, { itemId: item, printerId: o.a1, unitsPerTray: 15, trayHours: "21.67", usualGood: 14, filaments: [{ itemId: o.pla, grams: "174" }] });
    const j = await startPrint(o.actor, { printerId: o.a1, itemId: item, unitId: o.unit, planned: 15, plannedHours: "21.67", filaments: [{ itemId: o.pla, grams: "174" }] });
    expect(j.productionOrderId).toBeTruthy();
    let [op] = await listProductionOrders(o.actor);
    expect(op.op).toMatchObject({ status: "em_producao", qtyPlanned: 15 });
    expect(op.op.snapshot.auto).toBe(true);
    await finishPrint(o.actor, { id: j.id, outcome: "parcial", good: 13, hours: "21", filaments: [{ itemId: o.pla, grams: "174" }], failureReason: "Outro", finishedOn: todayIn("America/Sao_Paulo") });
    [op] = await listProductionOrders(o.actor);
    expect(op.op.status).toBe("concluida");   // 13 de 15: a OP automática vale pela bandeja, não fica pendurada

    // OP do plano aberta: a bandeja lançada sem OP entra nela, sem criar outra
    const planned = (await createProductionOrder(o.actor, { itemId: item, pieces: 28 }))!;
    const j2 = await recordPrint(o.actor, { printerId: o.a1, itemId: item, unitId: o.unit, printedOn: todayIn("America/Sao_Paulo"), planned: 15, good: 14, hours: "21",
      filaments: [{ itemId: o.pla, grams: "174" }] });
    expect(j2.productionOrderId).toBe(planned.id);
    expect(await listProductionOrders(o.actor)).toHaveLength(2);
    const auto = await adminSql()`select 1 from erp.audit_log where action = 'production_order.created' and data->>'automatica' = 'true'`;
    expect(auto).toHaveLength(1);
  });
});
