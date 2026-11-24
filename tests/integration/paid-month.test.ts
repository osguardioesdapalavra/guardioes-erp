import { beforeEach, describe, expect, it } from "vitest";
import { listItems } from "@/server/modules/catalog/catalog";
import { seedColecaoOrigem } from "@/server/modules/catalog/seed-origem";
import { getCompany, listCompanies } from "@/server/modules/organizations/organizations";
import { createOrder, listOrders } from "@/server/modules/sales/orders";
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
});

