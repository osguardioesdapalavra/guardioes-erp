import { beforeEach, describe, expect, it } from "vitest";
import { listItems } from "@/server/modules/catalog/catalog";
import { seedColecaoOrigem } from "@/server/modules/catalog/seed-origem";
import { getCompany, listCompanies } from "@/server/modules/organizations/organizations";
import { createLot, createOrder, listOrders, orderSummary } from "@/server/modules/sales/orders";
import { makeOrg, resetDb } from "../helpers";

beforeEach(resetDb);

describe("lista de pedidos · pagos no mês (mesmo número do painel)", () => {
  it("conta pela data do pagamento, em qualquer situação atual", async () => {
    const o = await makeOrg("Guardiões");
    await seedColecaoOrigem(o.actor);
    const [company] = await listCompanies(o.actor);
    const unit = (await getCompany(o.actor, company.id)).units[0].id;
    const kit = (await listItems(o.actor)).find((r) => r.item.sku === "KIT-1")!.item.id;
    const base = { customerName: "Maria", customerEmail: "m@exemplo.com", kind: "pronta_entrega" as const, channel: "manual" as const, unitId: unit,
      lines: [{ itemId: kit, qty: 1 }], alreadyDelivered: true };
    await createOrder(o.actor, { ...base, soldOn: "2026-10-25", payment: { paymentMethod: "pix", paidOn: "2026-10-25" } });
    const nov = (await createOrder(o.actor, { ...base, soldOn: "2026-11-10", payment: { paymentMethod: "pix", paidOn: "2026-11-10" } }))!;
    const r = await listOrders(o.actor, { paidMonth: "2026-11" });
    expect(r.map((x) => x.order.id)).toEqual([nov.id]);
    expect(r[0].order.status).toBe("entregue");          // não precisa estar com a situação "pago"
    expect(await listOrders(o.actor, { paidMonth: "2026-10" })).toHaveLength(1);
  });

  it("filtros combinados: os contadores usam os mesmos filtros da lista; lote, sem lote e período", async () => {
    const o = await makeOrg("Guardiões");
    await seedColecaoOrigem(o.actor);
    const [company] = await listCompanies(o.actor);
    const unit = (await getCompany(o.actor, company.id)).units[0].id;
    const kit = (await listItems(o.actor)).find((r) => r.item.sku === "KIT-1")!.item.id;
    const lot = await createLot(o.actor, { name: "Lote Fundador", capacity: 200 } as never);
    const pre = { customerName: "Ana", kind: "pre_venda" as const, channel: "manual" as const, unitId: unit, lines: [{ itemId: kit, qty: 1 }], lotId: lot.id };
    const pe = { customerName: "Bia", kind: "pronta_entrega" as const, channel: "manual" as const, unitId: unit, lines: [{ itemId: kit, qty: 1 }], alreadyDelivered: true };
    await createOrder(o.actor, { ...pre, soldOn: "2026-10-26", payment: { paymentMethod: "pix", paidOn: "2026-10-26" } });
    await createOrder(o.actor, { ...pre, soldOn: "2026-10-27", payment: { paymentMethod: "pix", paidOn: "2026-11-02" } });
    await createOrder(o.actor, { ...pre, soldOn: "2026-10-28" });                       // aguardando pagamento
    await createOrder(o.actor, { ...pe, soldOn: "2026-11-05", payment: { paymentMethod: "pix", paidOn: "2026-11-05" } });

    const sum = (f: Parameters<typeof orderSummary>[1]) => orderSummary(o.actor, f).then((r) => Object.fromEntries(r.map((x) => [x.status, x.n])));
    expect(await listOrders(o.actor)).toHaveLength(4);
    expect(await sum({})).toEqual({ pago: 2, aberto: 1, entregue: 1 });
    // cada botão mostra exatamente o que a lista vai ter
    expect(await listOrders(o.actor, { status: "pago" })).toHaveLength(2);
    expect(await listOrders(o.actor, { lotId: lot.id })).toHaveLength(3);
    expect(await listOrders(o.actor, { lotId: "sem" })).toHaveLength(1);
    expect(await sum({ lotId: lot.id })).toEqual({ pago: 2, aberto: 1 });
    // período pela data do pedido x do pagamento
    expect(await listOrders(o.actor, { from: "2026-10-01", to: "2026-10-31" })).toHaveLength(3);
    const novPaid = await listOrders(o.actor, { from: "2026-11-01", to: "2026-11-30", dateBy: "pagamento" });
    expect(novPaid.map((x) => x.order.customerName).sort()).toEqual(["Ana", "Bia"]);
    expect(await sum({ from: "2026-11-01", to: "2026-11-30", dateBy: "pagamento" })).toEqual({ pago: 1, entregue: 1 });
    expect(await listOrders(o.actor, { from: "2026-11-01", to: "2026-11-30", dateBy: "pagamento", status: "pago", lotId: lot.id })).toHaveLength(1);
  });
});

