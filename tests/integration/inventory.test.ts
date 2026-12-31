import { beforeEach, describe, expect, it } from "vitest";
import { createItem, getItem, listItems, setComponents, setItemArchived, updateItem } from "@/server/modules/catalog/catalog";
import { seedColecaoOrigem, SEED_ORIGEM } from "@/server/modules/catalog/seed-origem";
import {
  consumeReservation, countStock, listBalances, listMovements, moveStock, releaseReservation, reserveStock, transferStock,
} from "@/server/modules/inventory/inventory";
import { createUnit, getCompany, listCompanies } from "@/server/modules/organizations/organizations";
import { acceptInvitation, createInvitation, listRoles } from "@/server/modules/access/team";
import { adminSql, appSql, makeOrg, PASSWORD, resetDb } from "../helpers";

beforeEach(resetDb);

async function setup(name = "Guardiões") {
  const o = await makeOrg(name);
  const [company] = await listCompanies(o.actor);
  const { units } = await getCompany(o.actor, company.id);
  const atelie = units[0];
  const deposito = await createUnit(o.actor, company.id, { name: "Depósito", kind: "deposito" });
  const pla = await createItem(o.actor, { sku: "PLA-AZUL", name: "PLA Azul 1 kg", kind: "materia_prima", unit: "g", costRef: "0,12", minStock: "500" });
  return { ...o, atelie: atelie.id, deposito: deposito!.id, pla: pla!.id };
}

describe("catálogo", () => {
  it("cria item, impede SKU repetido e normaliza SKU em maiúsculas", async () => {
    const { actor } = await setup();
    const it1 = await createItem(actor, { sku: "sache-100x150", name: "Sachê", kind: "embalagem" });
    expect(it1!.sku).toBe("SACHE-100X150");
    await expect(createItem(actor, { sku: "SACHE-100X150", name: "Outro", kind: "embalagem" })).rejects.toMatchObject({ code: "conflict" });
    await expect(createItem(actor, { sku: "com espaço", name: "X item", kind: "embalagem" })).rejects.toMatchObject({ code: "validation" });
  });

  it("kit nunca tem estoque próprio", async () => {
    const { actor, atelie } = await setup();
    const kit = await createItem(actor, { sku: "KIT-1", name: "Kit 1", kind: "kit", sellable: true, price: "49,90" });
    expect(kit!.stockTracked).toBe(false);
    expect(kit!.price).toBe("49.90");
    await expect(moveStock(actor, { itemId: kit!.id, unitId: atelie, kind: "entrada", qty: 1, reason: "teste kit" }))
      .rejects.toMatchObject({ code: "invalid_state" });
  });

  it("composição recusa ciclo direto e indireto", async () => {
    const { actor } = await setup();
    const a = (await createItem(actor, { sku: "A", name: "Item A", kind: "componente" }))!;
    const b = (await createItem(actor, { sku: "B", name: "Item B", kind: "componente" }))!;
    const c = (await createItem(actor, { sku: "C", name: "Item C", kind: "componente" }))!;
    await setComponents(actor, a.id, [{ componentId: b.id, qty: 1 }]);
    await setComponents(actor, b.id, [{ componentId: c.id, qty: 2 }]);
    await expect(setComponents(actor, c.id, [{ componentId: a.id, qty: 1 }])).rejects.toMatchObject({ code: "invalid_state" });
    await expect(setComponents(actor, a.id, [{ componentId: a.id, qty: 1 }])).rejects.toMatchObject({ code: "invalid_state" });
    const got = await getItem(actor, a.id);
    expect(got.components.map((x) => x.sku)).toEqual(["B"]);
  });

  it("não troca a unidade de um item que já teve movimento, nem arquiva com saldo", async () => {
    const { actor, pla, atelie } = await setup();
    await moveStock(actor, { itemId: pla, unitId: atelie, kind: "entrada", qty: "1000", reason: "compra" });
    await expect(updateItem(actor, pla, { sku: "PLA-AZUL", name: "PLA Azul", kind: "materia_prima", unit: "kg" }))
      .rejects.toMatchObject({ code: "invalid_state" });
    await expect(setItemArchived(actor, pla, true)).rejects.toMatchObject({ code: "invalid_state" });
  });

  it("carga da Coleção Origem é completa e idempotente", async () => {
    const { actor } = await setup();
    const r1 = await seedColecaoOrigem(actor);
    expect(r1.created).toBe(SEED_ORIGEM.length);
    const r2 = await seedColecaoOrigem(actor);
    expect(r2.created).toBe(0);
    const figuras = (await listItems(actor, { kind: "produto" })).filter((x) => x.item.sku.startsWith("ORI-"));
    expect(figuras).toHaveLength(15);
    const raridades = figuras.map((f) => f.item.attributes.raridade);
    expect(raridades.filter((r) => r === "Comum")).toHaveLength(6);
    expect(raridades.filter((r) => r === "Incomum")).toHaveLength(4);
    expect(raridades.filter((r) => r === "Raro")).toHaveLength(4);
    expect(raridades.filter((r) => r === "Mítico")).toHaveLength(1);
    // tiragem de 200: 6×20 + 4×12 + 4×7 + 1×4
    expect(figuras.reduce((s, f) => s + Number(f.item.attributes.tiragem_por_200), 0)).toBe(200);
    const kits = await listItems(actor, { kind: "kit" });
    const k6 = kits.find((k) => k.item.sku === "KIT-6")!;
    const det = await getItem(actor, k6.item.id);
    expect(det.components.find((c) => c.sku === "PACOTE-ORIGEM")?.qty).toBe("6.000");
    expect(k6.item.price).toBe("197.40");
  });
});

describe("estoque", () => {
  it("entrada e saída atualizam saldo e gravam o saldo após cada movimento", async () => {
    const { actor, pla, atelie } = await setup();
    await moveStock(actor, { itemId: pla, unitId: atelie, kind: "entrada", qty: "1000", reason: "rolo novo", unitCost: "0,12" });
    const m = await moveStock(actor, { itemId: pla, unitId: atelie, kind: "saida", qty: "20,5", reason: "impressão teste" });
    expect(m.qty).toBe("-20.500");
    expect(m.balanceAfter).toBe("979.500");
    const [b] = await listBalances(actor);
    expect(b.onHand).toBe("979.500");
  });

  it("não deixa o saldo ficar negativo", async () => {
    const { actor, pla, atelie } = await setup();
    await moveStock(actor, { itemId: pla, unitId: atelie, kind: "entrada", qty: "100", reason: "sobra" });
    await expect(moveStock(actor, { itemId: pla, unitId: atelie, kind: "saida", qty: "100.001", reason: "demais" }))
      .rejects.toMatchObject({ code: "invalid_state", message: expect.stringContaining("no estoque: há") });
    const { rows } = await listMovements(actor);
    expect(rows).toHaveLength(1);   // a saída recusada não deixou rastro parcial
  });

  it("10 saídas simultâneas de 1 com 5 em estoque: exatamente 5 passam", async () => {
    const { actor, atelie } = await setup();
    const fig = (await createItem(actor, { sku: "ORI-13-JESUS", name: "Jesus", kind: "produto" }))!;
    await moveStock(actor, { itemId: fig.id, unitId: atelie, kind: "entrada", qty: 5, reason: "produção" });
    const results = await Promise.allSettled(Array.from({ length: 10 }, (_, i) =>
      moveStock(actor, { itemId: fig.id, unitId: atelie, kind: "saida", qty: 1, reason: `pedido ${i}` })));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(5);
    const [b] = await listBalances(actor);
    expect(b.onHand).toBe("0.000");
  });

  it("reserva protege o saldo: o reservado não pode sair por outra porta", async () => {
    const { actor, atelie } = await setup();
    const p = (await createItem(actor, { sku: "PACOTE", name: "Pacote", kind: "produto" }))!;
    await moveStock(actor, { itemId: p.id, unitId: atelie, kind: "entrada", qty: 3, reason: "embalados" });
    const r = await reserveStock(actor, { itemId: p.id, unitId: atelie, qty: 2, refType: "pedido", refId: "GP-AAAAA" });
    await expect(moveStock(actor, { itemId: p.id, unitId: atelie, kind: "saida", qty: 2, reason: "outra venda" }))
      .rejects.toMatchObject({ code: "invalid_state", message: expect.stringContaining("livres") });
    await expect(reserveStock(actor, { itemId: p.id, unitId: atelie, qty: 2, refType: "pedido", refId: "GP-BBBBB" }))
      .rejects.toMatchObject({ code: "invalid_state" });
    // reserva repetida para a mesma origem não duplica
    const again = await reserveStock(actor, { itemId: p.id, unitId: atelie, qty: 2, refType: "pedido", refId: "GP-AAAAA" });
    expect(again.id).toBe(r.id);
    await consumeReservation(actor, r.id);
    let [b] = await listBalances(actor);
    expect([b.onHand, b.reserved]).toEqual(["1.000", "0.000"]);
    const r2 = await reserveStock(actor, { itemId: p.id, unitId: atelie, qty: 1, refType: "pedido", refId: "GP-CCCCC" });
    await releaseReservation(actor, r2.id);
    [b] = await listBalances(actor);
    expect([b.onHand, b.reserved]).toEqual(["1.000", "0.000"]);
    await expect(releaseReservation(actor, r2.id)).rejects.toMatchObject({ code: "invalid_state" });
  });

  it("transferência é atômica e ligada pelos dois lados", async () => {
    const { actor, pla, atelie, deposito } = await setup();
    await moveStock(actor, { itemId: pla, unitId: deposito, kind: "entrada", qty: "2000", reason: "compra" });
    const { transferId } = await transferStock(actor, { itemId: pla, fromUnitId: deposito, toUnitId: atelie, qty: "750", reason: "levar ao ateliê" });
    const bal = await listBalances(actor);
    expect(Object.fromEntries(bal.map((b) => [b.unitName, b.onHand]))).toEqual({ "Ateliê": "750.000", "Depósito": "1250.000" });
    const { rows } = await listMovements(actor);
    expect(rows.filter((r) => r.m.transferId === transferId).map((r) => r.m.qty).sort()).toEqual(["-750.000", "750.000"]);
    await expect(transferStock(actor, { itemId: pla, fromUnitId: atelie, toUnitId: deposito, qty: "751", reason: "demais" }))
      .rejects.toMatchObject({ code: "invalid_state" });
    expect(Object.fromEntries((await listBalances(actor)).map((b) => [b.unitName, b.onHand]))).toEqual({ "Ateliê": "750.000", "Depósito": "1250.000" });
  });

  it("inventário lança só a diferença", async () => {
    const { actor, pla, atelie } = await setup();
    await moveStock(actor, { itemId: pla, unitId: atelie, kind: "entrada", qty: "1000", reason: "compra" });
    const m = await countStock(actor, { itemId: pla, unitId: atelie, counted: "962,4", reason: "pesagem mensal" });
    expect(m!.qty).toBe("-37.600");
    expect(await countStock(actor, { itemId: pla, unitId: atelie, counted: "962.4", reason: "conferência" })).toBeNull();
  });

  it("estoque mínimo marca item baixo", async () => {
    const { actor, pla, atelie } = await setup();
    await moveStock(actor, { itemId: pla, unitId: atelie, kind: "entrada", qty: "400", reason: "resto de rolo" });
    expect((await listBalances(actor, { onlyLow: true })).map((b) => b.sku)).toEqual(["PLA-AZUL"]);
  });

  it("movimentos são imutáveis, até para quem tem acesso total", async () => {
    const { actor, pla, atelie } = await setup();
    await moveStock(actor, { itemId: pla, unitId: atelie, kind: "entrada", qty: "10", reason: "x teste" });
    const admin = adminSql();
    await expect(admin`update erp.stock_movements set qty = 999`).rejects.toThrow(/somente inclusão/);
    await expect(admin`delete from erp.stock_movements`).rejects.toThrow(/somente inclusão/);
    await admin.end();
    const app = appSql();
    await expect(app`update erp.stock_movements set qty = 999`).rejects.toThrow(/permission denied/);
    await app.end();
  });

  it("operador pode movimentar mas não ajustar; atendimento não vê estoque", async () => {
    const { actor, pla, atelie } = await setup();
    const role = async (k: string) => (await listRoles(actor)).find((r) => r.key === k)!.id;
    const join = async (k: string, email: string) => {
      const { link } = await createInvitation(actor, { email, roleId: await role(k) });
      const r = await acceptInvitation(new URL(link).searchParams.get("token")!, { newAccount: { name: `Pessoa ${k}`, password: PASSWORD } }, {});
      return { userId: r.userId, orgId: actor.orgId };
    };
    const alm = await join("almoxarife", "alm@t.com");
    const vend = await join("atendimento", "vend@t.com");
    await expect(moveStock(alm, { itemId: pla, unitId: atelie, kind: "entrada", qty: "5", reason: "recebimento" })).resolves.toBeTruthy();
    await expect(moveStock(vend, { itemId: pla, unitId: atelie, kind: "entrada", qty: "5", reason: "tentativa" })).rejects.toMatchObject({ code: "forbidden" });
    await expect(listBalances(vend)).rejects.toMatchObject({ code: "forbidden" });   // vendedor e atendimento: sem estoque
    const op = await join("operador_producao", "op@t.com");
    await expect(moveStock(op, { itemId: pla, unitId: atelie, kind: "ajuste", qty: "-1", reason: "ajuste" })).rejects.toMatchObject({ code: "forbidden" });
  });

  it("isolamento: outra organização não vê nem movimenta itens alheios", async () => {
    const A = await setup("Org A");
    const B = await setup("Org B");
    await moveStock(A.actor, { itemId: A.pla, unitId: A.atelie, kind: "entrada", qty: "10", reason: "da A" });
    await expect(moveStock(B.actor, { itemId: A.pla, unitId: B.atelie, kind: "entrada", qty: "1", reason: "invasão" }))
      .rejects.toMatchObject({ code: "not_found" });
    await expect(moveStock(B.actor, { itemId: B.pla, unitId: A.atelie, kind: "entrada", qty: "1", reason: "invasão" }))
      .rejects.toMatchObject({ code: "not_found" });
    expect(await listBalances(B.actor)).toHaveLength(0);
    expect((await listItems(B.actor)).map((i) => i.item.sku)).toEqual(["PLA-AZUL"]);
  });
});
