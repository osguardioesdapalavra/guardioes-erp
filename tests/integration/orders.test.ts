import { choosePackaging, getShipping, saveShipping } from "@/server/modules/sales/shipping";
import { beforeEach, describe, expect, it } from "vitest";
import { listItems } from "@/server/modules/catalog/catalog";
import { seedColecaoOrigem } from "@/server/modules/catalog/seed-origem";
import { listBalances, moveStock } from "@/server/modules/inventory/inventory";
import { getCompany, listCompanies } from "@/server/modules/organizations/organizations";
import { acceptInvitation, createInvitation, listRoles, updateRolePermissions } from "@/server/modules/access/team";
import {
  advanceOrder, cancelOrder, createLot, createOrder, getOrder, listLots, listOrders, markPaid, productionDemand, updateLot, updateOrder,
} from "@/server/modules/sales/orders";
import { adminSql, appSql, makeOrg, makeUser, resetDb } from "../helpers";

beforeEach(resetDb);

async function setup(name = "Guardiões") {
  const o = await makeOrg(name);
  await seedColecaoOrigem(o.actor);
  const [company] = await listCompanies(o.actor);
  const { units } = await getCompany(o.actor, company.id);
  const all = await listItems(o.actor);
  const id = (sku: string) => all.find((r) => r.item.sku === sku)!.item.id;
  const lot = await createLot(o.actor, { name: "Lote Fundador", capacity: 3 });
  return { ...o, unit: units[0].id, id, lot: lot!.id };
}

const cliente = { customerName: "Maria Cliente", customerEmail: "maria@exemplo.com", customerPhone: "(47) 99999-0000" };

async function stock(actor: { userId: string; orgId: string }, unitId: string, itemId: string, qty: number) {
  await moveStock(actor, { itemId, unitId, kind: "entrada", qty, reason: "estoque de teste" });
}

async function balance(actor: { userId: string; orgId: string }, itemId: string) {
  const b = (await listBalances(actor)).find((x) => x.itemId === itemId);
  return { onHand: Number(b?.onHand ?? 0), reserved: Number(b?.reserved ?? 0) };
}

describe("pedidos · criação e preços", () => {
  it("usa o preço do catálogo, numera em sequência e calcula total = subtotal − desconto + frete", async () => {
    const { actor, unit, id, lot } = await setup();
    const a = await createOrder(actor, { ...cliente, kind: "pre_venda", lotId: lot, unitId: unit,
      lines: [{ itemId: id("KIT-3"), qty: 1 }, { itemId: id("KIT-1"), qty: 2 }], discount: "10,00", shipping: "25,50" });
    expect(a!.number).toBe(1);
    expect(a!.subtotal).toBe("219.50");      // 119,70 + 2 × 49,90
    expect(a!.total).toBe("235.00");         // 219,50 − 10 + 25,50
    expect(a!.customerPhone).toBe("47999990000");
    const b = await createOrder(actor, { ...cliente, kind: "pre_venda", lotId: lot, unitId: unit, lines: [{ itemId: id("KIT-1"), qty: 1 }] });
    expect(b!.number).toBe(2);
  });

  it("recusa item não vendável, desconto acima do subtotal e pré-venda sem lote", async () => {
    const { actor, unit, id, lot } = await setup();
    await expect(createOrder(actor, { ...cliente, kind: "pre_venda", lotId: lot, unitId: unit, lines: [{ itemId: id("SACHE-100X150"), qty: 1 }] }))
      .rejects.toMatchObject({ code: "invalid_state" });
    await expect(createOrder(actor, { ...cliente, kind: "pre_venda", lotId: lot, unitId: unit, lines: [{ itemId: id("KIT-1"), qty: 1 }], discount: "60" }))
      .rejects.toMatchObject({ code: "validation" });
    await expect(createOrder(actor, { ...cliente, kind: "pre_venda", unitId: unit, lines: [{ itemId: id("KIT-1"), qty: 1 }] }))
      .rejects.toMatchObject({ code: "validation" });
    await expect(createOrder(actor, { ...cliente, customerDoc: "111.111.111-11", kind: "pre_venda", lotId: lot, unitId: unit, lines: [{ itemId: id("KIT-1"), qty: 1 }] }))
      .rejects.toMatchObject({ code: "validation" });
  });

  it("desconto acima de 10% exige quem pode conceder desconto", async () => {
    const { actor, org, unit, id, lot } = await setup();
    const roles = await listRoles(actor);
    // papel que lança pedido mas não concede desconto (o Vendedor padrão só usa o CRM)
    const vendedor = roles.find((r) => r.key === "atendimento")!;
    await updateRolePermissions(actor, vendedor.id, ["org.read", "sales.read", "sales.manage", "catalog.read"]);
    const inv = await createInvitation(actor, { email: "vend@teste.com", roleId: vendedor.id });
    const v = await acceptInvitation(new URL(inv.link).searchParams.get("token")!, { newAccount: { name: "Vendedor Teste", password: "Guardioes#2026" } }, {});
    const vend = { userId: v.userId, orgId: org.orgId };
    const base = { ...cliente, kind: "pre_venda" as const, lotId: lot, unitId: unit, lines: [{ itemId: id("KIT-3"), qty: 1 }] };
    await expect(createOrder(vend, { ...base, discount: "20" })).rejects.toMatchObject({ code: "forbidden" });   // 16,7%
    expect((await createOrder(vend, { ...base, discount: "11,97" }))!.total).toBe("107.73");                   // 10% exatos
    expect((await createOrder(actor, { ...base, discount: "20" }))!.total).toBe("99.70");                     // admin pode
  });

  it("a mesma referência externa no mesmo canal não entra duas vezes", async () => {
    const { actor, unit, id, lot } = await setup();
    const base = { ...cliente, kind: "pre_venda" as const, channel: "site" as const, lotId: lot, unitId: unit, lines: [{ itemId: id("KIT-1"), qty: 1 }] };
    await createOrder(actor, { ...base, externalRef: "GP-12345" });
    await expect(createOrder(actor, { ...base, externalRef: "GP-12345" })).rejects.toMatchObject({ code: "conflict" });
    await createOrder(actor, { ...base, channel: "manual", externalRef: "GP-12345" });
  });
});

describe("pedidos · pré-venda e lote", () => {
  it("pré-venda não reserva estoque; o lote limita pedidos pagos, inclusive em pagamentos simultâneos", async () => {
    const { actor, unit, id, lot } = await setup();
    const mk = () => createOrder(actor, { ...cliente, kind: "pre_venda", lotId: lot, unitId: unit, lines: [{ itemId: id("KIT-1"), qty: 1 }] });
    const os = [];
    for (let i = 0; i < 6; i++) os.push((await mk())!);
    expect(await balance(actor, id("PACOTE-ORIGEM"))).toEqual({ onHand: 0, reserved: 0 });
    const results = await Promise.allSettled(os.map((o, i) => markPaid(actor, o.id, { paymentMethod: "pix", paymentRef: `PIX-${i}` })));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(3);
    const lots = await listLots(actor);
    expect(lots[0]).toMatchObject({ paid: 3, open: 3, capacity: 3 });
    // lote cheio: não aceita pedido novo; pagamento já recebido entra com a marcação explícita
    await expect(mk()).rejects.toMatchObject({ code: "invalid_state" });
    const rest = (await listOrders(actor, { status: "aberto" }))[0].order;
    const r = await markPaid(actor, rest.id, { paymentMethod: "pix", overCapacity: true });
    expect(r.order.status).toBe("pago");
    const { events } = await getOrder(actor, rest.id);
    expect(events.at(-1)!.e.note).toContain("acima do limite");
  });

  it("pagamento repetido com a mesma referência não duplica; outra referência é conflito", async () => {
    const { actor, unit, id, lot } = await setup();
    const o = (await createOrder(actor, { ...cliente, kind: "pre_venda", lotId: lot, unitId: unit, lines: [{ itemId: id("KIT-1"), qty: 1 }] }))!;
    expect((await markPaid(actor, o.id, { paymentMethod: "pix", paymentRef: "MP-1" })).repeated).toBe(false);
    expect((await markPaid(actor, o.id, { paymentMethod: "pix", paymentRef: "MP-1" })).repeated).toBe(true);
    await expect(markPaid(actor, o.id, { paymentMethod: "pix", paymentRef: "MP-2" })).rejects.toMatchObject({ code: "conflict" });
    const { events } = await getOrder(actor, o.id);
    expect(events.map((e) => e.e.toStatus)).toEqual(["aberto", "pago"]);
  });

  it("fluxo completo: pago → produção → separado (reserva) → enviado (baixa) → entregue, e demanda de produção", async () => {
    const { actor, unit, id, lot } = await setup();
    const o = (await createOrder(actor, { ...cliente, kind: "pre_venda", lotId: lot, unitId: unit,
      lines: [{ itemId: id("KIT-3"), qty: 1 }, { itemId: id("KIT-1"), qty: 1 }] }))!;
    await markPaid(actor, o.id, { paymentMethod: "cartao" });
    const dem = await productionDemand(actor);
    expect(dem.orders).toBe(1);
    expect(dem.rows.find((r) => r.sku === "PACOTE-ORIGEM")).toMatchObject({ needed: "4.000", missing: "4.000" });
    expect(dem.rows.find((r) => r.sku.endsWith("-ENVIO"))).toBeUndefined();   // embalagem de envio não é demanda de produção

    await advanceOrder(actor, o.id, "em_producao");
    // sem pacotes prontos não dá para separar
    await expect(advanceOrder(actor, o.id, "pronto")).rejects.toThrow("Falta estoque nesta unidade: PACOTE-ORIGEM (precisa 4 un, livre 0 un).");
    await stock(actor, unit, id("PACOTE-ORIGEM"), 10);
    await stock(actor, unit, id("ENVELOPE-ENVIO"), 5);   // 4 pacotes: um envelope para o pedido todo
    await advanceOrder(actor, o.id, "pronto");
    expect(await balance(actor, id("PACOTE-ORIGEM"))).toEqual({ onHand: 10, reserved: 4 });
    expect((await productionDemand(actor)).orders).toBe(0);   // separado sai da demanda

    await expect(advanceOrder(actor, o.id, "entregue")).rejects.toMatchObject({ code: "invalid_state" });
    const sent = await advanceOrder(actor, o.id, "enviado", { trackingCode: "BR123456789BR" });
    expect(sent!.trackingCode).toBe("BR123456789BR");
    expect(await balance(actor, id("PACOTE-ORIGEM"))).toEqual({ onHand: 6, reserved: 0 });
    expect(await balance(actor, id("ENVELOPE-ENVIO"))).toEqual({ onHand: 4, reserved: 0 });
    await advanceOrder(actor, o.id, "entregue");
    const { order, events, reservations } = await getOrder(actor, o.id);
    expect(order.status).toBe("entregue");
    expect(events.map((e) => e.e.toStatus)).toEqual(["aberto", "pago", "em_producao", "pronto", "enviado", "entregue"]);
    expect(reservations.every((r) => r.r.status === "consumida")).toBe(true);
    await expect(cancelOrder(actor, o.id, "desistiu")).rejects.toMatchObject({ code: "invalid_state" });
  });

  it("sem envelope em estoque a separação segue, sem baixar embalagem, e avisa no pedido", async () => {
    const { actor, unit, id, lot } = await setup();
    const o = (await createOrder(actor, { ...cliente, kind: "pre_venda", lotId: lot, unitId: unit, lines: [{ itemId: id("KIT-1"), qty: 1 }] }))!;
    await markPaid(actor, o.id, { paymentMethod: "pix" });
    await stock(actor, unit, id("PACOTE-ORIGEM"), 3);
    await advanceOrder(actor, o.id, "pronto");
    expect(await balance(actor, id("PACOTE-ORIGEM"))).toEqual({ onHand: 3, reserved: 1 });
    const { events, reservations } = await getOrder(actor, o.id);
    expect(events.at(-1)!.e.note).toContain("ENVELOPE-ENVIO");
    expect(reservations).toHaveLength(1);
    await advanceOrder(actor, o.id, "enviado");
    expect(await balance(actor, id("PACOTE-ORIGEM"))).toEqual({ onHand: 2, reserved: 0 });
  });

  it("lote não aceita capacidade menor que os pagos e pode ser encerrado", async () => {
    const { actor, unit, id, lot } = await setup();
    for (let i = 0; i < 2; i++) {
      const o = (await createOrder(actor, { ...cliente, kind: "pre_venda", lotId: lot, unitId: unit, lines: [{ itemId: id("KIT-1"), qty: 1 }] }))!;
      await markPaid(actor, o.id, { paymentMethod: "pix" });
    }
    await expect(updateLot(actor, lot, { name: "Lote Fundador", capacity: 1 })).rejects.toMatchObject({ code: "validation" });
    await updateLot(actor, lot, { name: "Lote Fundador", capacity: 200, closed: true });
    await expect(createOrder(actor, { ...cliente, kind: "pre_venda", lotId: lot, unitId: unit, lines: [{ itemId: id("KIT-1"), qty: 1 }] }))
      .rejects.toMatchObject({ code: "invalid_state" });
  });
});

describe("pedidos · pronta entrega", () => {
  it("reserva ao criar, recusa sem saldo, edita re-reservando e cancelamento libera", async () => {
    const { actor, unit, id } = await setup();
    const base = { ...cliente, kind: "pronta_entrega" as const, unitId: unit };
    await expect(createOrder(actor, { ...base, lines: [{ itemId: id("KIT-1"), qty: 1 }] })).rejects.toMatchObject({ code: "invalid_state" });
    expect((await listOrders(actor)).length).toBe(0);   // nada ficou pela metade
    await stock(actor, unit, id("PACOTE-ORIGEM"), 5);
    await stock(actor, unit, id("ENVELOPE-ENVIO"), 5);
    const o = (await createOrder(actor, { ...base, lines: [{ itemId: id("KIT-3"), qty: 1 }] }))!;
    expect(await balance(actor, id("PACOTE-ORIGEM"))).toEqual({ onHand: 5, reserved: 3 });
    // segundo pedido maior que o livre falha inteiro
    await expect(createOrder(actor, { ...base, lines: [{ itemId: id("KIT-3"), qty: 1 }] })).rejects.toMatchObject({ code: "invalid_state" });
    await updateOrder(actor, o.id, { ...base, lines: [{ itemId: id("KIT-1"), qty: 2 }] });
    expect(await balance(actor, id("PACOTE-ORIGEM"))).toEqual({ onHand: 5, reserved: 2 });
    expect(await balance(actor, id("ENVELOPE-ENVIO"))).toEqual({ onHand: 5, reserved: 1 });   // 1 por pedido, não por kit
    await cancelOrder(actor, o.id, "cliente desistiu");
    expect(await balance(actor, id("PACOTE-ORIGEM"))).toEqual({ onHand: 5, reserved: 0 });
    await expect(updateOrder(actor, o.id, { ...base, lines: [{ itemId: id("KIT-1"), qty: 1 }] })).rejects.toMatchObject({ code: "invalid_state" });
  });

  it("pronta entrega pula a produção e baixa no envio", async () => {
    const { actor, unit, id } = await setup();
    await stock(actor, unit, id("PACOTE-ORIGEM"), 2);
    await stock(actor, unit, id("ENVELOPE-ENVIO"), 2);
    const o = (await createOrder(actor, { ...cliente, kind: "pronta_entrega", unitId: unit, lines: [{ itemId: id("KIT-1"), qty: 1 }] }))!;
    await expect(advanceOrder(actor, o.id, "pronto")).rejects.toMatchObject({ code: "invalid_state" });   // falta pagar
    await markPaid(actor, o.id, { paymentMethod: "dinheiro" });
    await expect(advanceOrder(actor, o.id, "em_producao")).rejects.toMatchObject({ code: "invalid_state" });
    await advanceOrder(actor, o.id, "pronto");
    await advanceOrder(actor, o.id, "enviado");
    expect(await balance(actor, id("PACOTE-ORIGEM"))).toEqual({ onHand: 1, reserved: 0 });
  });
});

describe("pedidos · venda lançada depois (Mercado Livre, ponto de venda)", () => {
  it("data da venda, preço do canal e pagamento com data, tudo no mesmo lançamento", async () => {
    const { actor, unit, id } = await setup();
    await stock(actor, unit, id("PACOTE-ORIGEM"), 5);
    await stock(actor, unit, id("ENVELOPE-ENVIO"), 5);
    const o = (await createOrder(actor, { ...cliente, kind: "pronta_entrega", channel: "mercado_livre", unitId: unit, externalRef: "ML-2000001",
      lines: [{ itemId: id("KIT-1"), qty: 1, unitPrice: "59,90" }], shipping: "0", soldOn: "2026-11-10",
      payment: { paymentMethod: "Mercado Livre", paidOn: "2026-11-12", paymentRef: "ML-2000001" } }))!;
    expect(o).toMatchObject({ status: "pago", channel: "mercado_livre", subtotal: "59.90", total: "59.90", paymentMethod: "Mercado Livre" });
    const { order, events } = await getOrder(actor, o.id);
    expect(order.createdAt.toISOString().slice(0, 10)).toBe("2026-11-10");
    expect(order.paidAt!.toISOString().slice(0, 10)).toBe("2026-11-12");
    expect(events.at(-1)!.e.note).toContain("Pago em 12/11/2026");
    await expect(createOrder(actor, { ...cliente, kind: "pronta_entrega", channel: "mercado_livre", unitId: unit, externalRef: "ML-2000001",
      lines: [{ itemId: id("KIT-1"), qty: 1 }] })).rejects.toMatchObject({ code: "conflict" });   // mesma venda do ML não entra duas vezes
    await expect(createOrder(actor, { ...cliente, kind: "pronta_entrega", unitId: unit, lines: [{ itemId: id("KIT-1"), qty: 1 }], soldOn: "2099-01-01" }))
      .rejects.toMatchObject({ code: "validation" });
  });
});

describe("pedidos · venda anterior ao controle de estoque", () => {
  it("já entregue: entra entregue, sem reservar nem baixar estoque", async () => {
    const { actor, unit, id } = await setup();
    const o = (await createOrder(actor, { ...cliente, kind: "pronta_entrega", channel: "ponto_venda", unitId: unit, soldOn: "2026-11-05",
      lines: [{ itemId: id("KIT-3"), qty: 1 }], payment: { paymentMethod: "pix", paidOn: "2026-11-05" }, alreadyDelivered: true, takeStock: false }))!;
    expect(o.status).toBe("entregue");
    expect(await balance(actor, id("PACOTE-ORIGEM"))).toEqual({ onHand: 0, reserved: 0 });
    const { events } = await getOrder(actor, o.id);
    expect(events.map((e) => e.e.toStatus)).toEqual(["aberto", "pago", "entregue"]);
    await expect(createOrder(actor, { ...cliente, kind: "pronta_entrega", unitId: unit, lines: [{ itemId: id("KIT-1"), qty: 1 }], alreadyDelivered: true }))
      .rejects.toMatchObject({ code: "validation" });   // sem pagamento precisa do vencimento
    // entregue agora, a prazo: baixa o estoque e fica a receber
    await stock(actor, unit, id("PACOTE-ORIGEM"), 3);
    await stock(actor, unit, id("ENVELOPE-ENVIO"), 3);
    const fiado = (await createOrder(actor, { ...cliente, kind: "pronta_entrega", unitId: unit, lines: [{ itemId: id("KIT-1"), qty: 1 }],
      alreadyDelivered: true, takeStock: true, paymentDueOn: "2026-12-01" }))!;
    expect(fiado).toMatchObject({ status: "entregue", paidAt: null, paymentDueOn: "2026-12-01" });
    expect(await balance(actor, id("PACOTE-ORIGEM"))).toEqual({ onHand: 2, reserved: 0 });
    const paid = await markPaid(actor, fiado.id, { paymentMethod: "pix" });
    expect(paid.order).toMatchObject({ status: "entregue" });
    expect(paid.order.paidAt).not.toBeNull();
    // lançou errado: cancela o lançamento (não baixou estoque) e lança de novo
    const c = await cancelOrder(actor, o.id, "lançado com o kit errado");
    expect(c!.status).toBe("cancelado");
  });
});

describe("pedidos · embalagem de envio por pedido", () => {
  it("até 6 itens vai em envelope, acima em caixa; o limite é editável", async () => {
    const { actor, unit, id } = await setup();
    await stock(actor, unit, id("PACOTE-ORIGEM"), 20);
    await stock(actor, unit, id("ENVELOPE-ENVIO"), 5);
    await stock(actor, unit, id("CAIXA-ENVIO"), 5);
    const base = { ...cliente, kind: "pronta_entrega" as const, unitId: unit };
    await createOrder(actor, { ...base, lines: [{ itemId: id("KIT-6"), qty: 1 }] });
    expect(await balance(actor, id("ENVELOPE-ENVIO"))).toEqual({ onHand: 5, reserved: 1 });
    await createOrder(actor, { ...base, lines: [{ itemId: id("KIT-6"), qty: 1 }, { itemId: id("KIT-1"), qty: 1 }] });
    expect(await balance(actor, id("CAIXA-ENVIO"))).toEqual({ onHand: 5, reserved: 1 });
    const { settings } = await getShipping(actor);
    expect(settings.envelopeMaxItems).toBe(6);
    await saveShipping(actor, { envelopeItemId: settings.envelopeItemId ?? "", boxItemId: settings.boxItemId ?? "", envelopeMaxItems: 2 });
    await createOrder(actor, { ...base, lines: [{ itemId: id("KIT-3"), qty: 1 }] });
    expect(await balance(actor, id("CAIXA-ENVIO"))).toEqual({ onHand: 5, reserved: 2 });
  });
  it("escolha da embalagem ignora a própria embalagem e cai para a que existir", () => {
    const s = { envelopeItemId: "env", boxItemId: "box", envelopeMaxItems: 6 };
    expect(choosePackaging(s, [{ itemId: "p", qty: "6.000" }])).toBe("env");
    expect(choosePackaging(s, [{ itemId: "p", qty: "6.000" }, { itemId: "env", qty: "1.000" }])).toBe("env");
    expect(choosePackaging(s, [{ itemId: "p", qty: "7.000" }])).toBe("box");
    expect(choosePackaging({ ...s, boxItemId: null }, [{ itemId: "p", qty: "9.000" }])).toBe("env");
    expect(choosePackaging({ envelopeItemId: null, boxItemId: null, envelopeMaxItems: 6 }, [{ itemId: "p", qty: "1.000" }])).toBeNull();
  });
});

describe("pedidos · permissões e isolamento", () => {
  it("expedição avança envio mas não cria nem cancela; organizações não se enxergam", async () => {
    const g = await setup("Guardiões");
    const roles = await listRoles(g.actor);
    const exp = roles.find((r) => r.key === "expedicao")!;
    const inv = await createInvitation(g.actor, { email: "exp@teste.com", roleId: exp.id });
    const e = await acceptInvitation(new URL(inv.link).searchParams.get("token")!, { newAccount: { name: "Expedição Teste", password: "Guardioes#2026" } }, {});
    const expActor = { userId: e.userId, orgId: g.org.orgId };
    await stock(g.actor, g.unit, g.id("PACOTE-ORIGEM"), 2);
    await stock(g.actor, g.unit, g.id("ENVELOPE-ENVIO"), 2);
    const o = (await createOrder(g.actor, { ...cliente, kind: "pronta_entrega", unitId: g.unit, lines: [{ itemId: g.id("KIT-1"), qty: 1 }] }))!;
    await markPaid(g.actor, o.id, { paymentMethod: "pix" });
    await expect(createOrder(expActor, { ...cliente, kind: "pronta_entrega", unitId: g.unit, lines: [{ itemId: g.id("KIT-1"), qty: 1 }] }))
      .rejects.toMatchObject({ code: "forbidden" });
    await expect(cancelOrder(expActor, o.id, "teste")).rejects.toMatchObject({ code: "forbidden" });
    await advanceOrder(expActor, o.id, "pronto");
    await advanceOrder(expActor, o.id, "enviado");

    const outra = await setup("Outra Fábrica");
    await expect(getOrder(outra.actor, o.id)).rejects.toMatchObject({ code: "not_found" });
    expect(await listOrders(outra.actor)).toHaveLength(0);
    await expect(markPaid(outra.actor, o.id, { paymentMethod: "pix" })).rejects.toMatchObject({ code: "not_found" });
    // e o item de outra organização não entra no pedido
    await expect(createOrder(outra.actor, { ...cliente, kind: "pronta_entrega", unitId: outra.unit, lines: [{ itemId: g.id("KIT-1"), qty: 1 }] }))
      .rejects.toMatchObject({ code: "not_found" });
    // estranho sem vínculo
    const x = await makeUser();
    await expect(listOrders({ userId: x.id, orgId: g.org.orgId })).rejects.toMatchObject({ code: "forbidden" });
  });

  it("histórico é imutável e a RLS isola pedidos em SQL puro", async () => {
    const g = await setup();
    const o = (await createOrder(g.actor, { ...cliente, kind: "pre_venda", lotId: g.lot, unitId: g.unit, lines: [{ itemId: g.id("KIT-1"), qty: 1 }] }))!;
    const admin = adminSql();
    await expect(admin`update erp.order_events set note = 'x' where order_id = ${o.id}`).rejects.toThrow(/somente inclusão/);
    await admin.end();
    const app = appSql();
    const rows = await app.begin(async (tx) => {
      await tx`select set_config('app.org_id', ${crypto.randomUUID()}, true)`;
      return tx`select count(*)::int as n from erp.orders`;
    });
    await app.end();
    expect(rows[0].n).toBe(0);
  });
});
