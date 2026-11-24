import { beforeEach, describe, expect, it } from "vitest";
import { listItems } from "@/server/modules/catalog/catalog";
import { seedColecaoOrigem } from "@/server/modules/catalog/seed-origem";
import { listBalances, moveStock } from "@/server/modules/inventory/inventory";
import { getCompany, listCompanies } from "@/server/modules/organizations/organizations";
import { deliverOrders, dispatchQueue, pickList, pickOrders, shipOrders } from "@/server/modules/sales/dispatch";
import { createLot, createOrder, getOrder, markPaid } from "@/server/modules/sales/orders";
import { makeOrg, resetDb } from "../helpers";

beforeEach(resetDb);

const cliente = { customerName: "Maria Cliente", customerEmail: "maria@exemplo.com", shippingAddress: { cidade: "Joinville", uf: "SC", cep: "89200000" } };

describe("fila de envios em lote", () => {
  it("separa quem tem estoque na ordem de pagamento, envia com rastreio e marca entregue", async () => {
    const o = await makeOrg("Guardiões");
    await seedColecaoOrigem(o.actor);
    const [company] = await listCompanies(o.actor);
    const unit = (await getCompany(o.actor, company.id)).units[0].id;
    const all = await listItems(o.actor);
    const id = (sku: string) => all.find((r) => r.item.sku === sku)!.item.id;
    const lot = (await createLot(o.actor, { name: "Lote Fundador", capacity: 10, shipsOn: "2026-12-05" }))!.id;
    await moveStock(o.actor, { itemId: id("PACOTE-ORIGEM"), unitId: unit, kind: "entrada", qty: "4", unitCost: "7.29", reason: "teste" });
    await moveStock(o.actor, { itemId: id("ENVELOPE-ENVIO"), unitId: unit, kind: "entrada", qty: "10", unitCost: "1", reason: "teste" });

    const mk = async (qty: number) => {
      const r = (await createOrder(o.actor, { ...cliente, kind: "pre_venda", lotId: lot, unitId: unit, lines: [{ itemId: id("KIT-1"), qty }] }))!;
      await markPaid(o.actor, r.id, { paymentMethod: "pix" });
      return r;
    };
    const a = await mk(3);   // 3 pacotes
    const b = await mk(3);   // não cabe: sobrou 1
    const c = await mk(1);   // cabe no que sobrou

    const q = await dispatchQueue(o.actor);
    expect(q.toPick.map((x) => [x.o.id, x.ready])).toEqual([[a.id, true], [b.id, false], [c.id, true]]);
    expect(q.toPick[1].problem).toContain("PACOTE-ORIGEM");
    expect(q.toPick[0].o.lotShipsOn).toBe("2026-12-05");

    const r = await pickOrders(o.actor, [a.id, b.id, c.id]);
    expect(r.ok).toHaveLength(2);
    expect(r.failed).toHaveLength(1);
    expect(r.failed[0].reason).toContain("Falta estoque");

    const pl = await pickList(o.actor);
    expect(pl.totals.find((x) => x.sku === "PACOTE-ORIGEM")!.qty).toBe("4.000");
    expect(pl.totals.find((x) => x.sku === "ENVELOPE-ENVIO")!.qty).toBe("2.000");

    const s = await shipOrders(o.actor, [{ id: a.id, tracking: "AB123456789BR" }, { id: c.id }]);
    expect(s.ok).toHaveLength(2);
    expect((await getOrder(o.actor, a.id)).order).toMatchObject({ status: "enviado", trackingCode: "AB123456789BR" });
    const bal = (await listBalances(o.actor)).find((x) => x.itemId === id("PACOTE-ORIGEM"))!;
    expect(Number(bal.onHand)).toBe(0);

    expect((await deliverOrders(o.actor, [a.id])).ok).toHaveLength(1);
    const q2 = await dispatchQueue(o.actor);
    expect(q2.toPick.map((x) => x.o.id)).toEqual([b.id]);
    expect(q2.shipped.map((x) => x.o.id)).toEqual([c.id]);
  });
});

