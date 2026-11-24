import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { listItems } from "@/server/modules/catalog/catalog";
import { seedColecaoOrigem } from "@/server/modules/catalog/seed-origem";
import { importMlSales, mapChannelSku, parseMlDate, parseMlSheet } from "@/server/modules/sales/ml-import";
import { getOrder, listOrders, productionDemand } from "@/server/modules/sales/orders";
import { makeOrg, resetDb } from "../helpers";

beforeEach(resetDb);

// planilha real exportada do ML em 17/11 (dados do comprador trocados) + 2 vendas fictícias (SKU sem ligação e cancelada)
const fx = () => readFileSync("tests/fixtures/ml/vendas-ml.xlsx");

describe("planilha de vendas do Mercado Livre", () => {
  it("lê o arquivo do jeito que o ML exporta (cabeçalho na linha 6, datas por extenso)", () => {
    expect(parseMlDate("11 de novembro de 2026 09:51 hs.")).toBe("2026-11-11T09:51:00-03:00");
    expect(parseMlDate("12 de novembro  11:28", 2026)).toBe("2026-11-12T11:28:00-03:00");
    const v = parseMlSheet(fx());
    expect(v).toHaveLength(3);
    expect(v[0]).toMatchObject({ number: "2000015985432801", status: "entregue", units: 1, revenue: 14970n, saleFee: 2470n, shippingFee: 1815n,
      buyerShipping: 0n, net: 10685n, sku: "GP-ORIGEM-3UN", listing: "MLB7973532032", listingType: "Premium", uf: "SC", cep: "89250000",
      doc: "52998224725", tracking: "AA000000000BR", soldAt: "2026-11-11T09:51:00-03:00", deliveredAt: "2026-11-12T11:28:00-03:00" });
    expect(v.map((x) => x.status)).toEqual(["entregue", "pago", "cancelado"]);
  });

  it("importa com o SKU ligado, guarda tarifa e líquido, não baixa estoque do que já foi enviado e não duplica", async () => {
    const o = await makeOrg("Guardiões");
    await seedColecaoOrigem(o.actor);
    const all = await listItems(o.actor);
    const id = (sku: string) => all.find((r) => r.item.sku === sku)!.item.id;

    const first = await importMlSales(o.actor, parseMlSheet(fx()));
    expect(first.created).toEqual([]);
    expect(first.unmapped.map((u) => u.sku).sort()).toEqual(["GP-ORIGEM-1UN", "GP-ORIGEM-3UN"]);
    expect(first.ignoredCanceled).toBe(1);

    await mapChannelSku(o.actor, { channel: "mercado_livre", externalSku: "GP-ORIGEM-3UN", itemId: id("KIT-3") });
    await mapChannelSku(o.actor, { channel: "mercado_livre", externalSku: "GP-ORIGEM-1UN", itemId: id("KIT-1") });
    const r = await importMlSales(o.actor, parseMlSheet(fx()));
    expect(r.created).toEqual(["2000015985432801", "2000099999990001"]);

    const list = await listOrders(o.actor);
    const kit3 = list.find((x) => x.order.externalRef === "2000015985432801")!.order;
    expect(kit3).toMatchObject({ channel: "mercado_livre", kind: "pronta_entrega", status: "entregue", subtotal: "149.70", total: "149.70",
      trackingCode: "AA000000000BR", customerDoc: "52998224725" });
    expect(kit3.priceDetail).toMatchObject({ tarifaVenda: "24.70", tarifaEnvio: "18.15", liquido: "106.85", tipoAnuncio: "Premium" });
    expect(kit3.notes).toContain("não foi baixado");
    const { events } = await getOrder(o.actor, kit3.id);
    expect(events.map((e) => e.e.toStatus)).toEqual(["aberto", "pago", "entregue"]);

    const novo = list.find((x) => x.order.externalRef === "2000099999990001")!.order;
    expect(novo.status).toBe("pago");                       // ainda a despachar: passa pela separação normal
    expect((await productionDemand(o.actor)).orders).toBe(0);   // pronta entrega não vira demanda de pré-venda

    const again = await importMlSales(o.actor, parseMlSheet(fx()));
    expect(again.created).toEqual([]);
    expect(again.skipped).toBe(2);

    // cancelada depois de importada: cancela se ainda não saiu
    const cancel = parseMlSheet(fx()).filter((x) => x.number === "2000099999990001").map((x) => ({ ...x, status: "cancelado" as const, state: "Cancelada" }));
    expect((await importMlSales(o.actor, cancel)).canceled).toEqual(["2000099999990001"]);
  });

  it("recusa arquivo que não é a planilha do ML", () => {
    expect(() => parseMlSheet(Buffer.from("não é excel"))).toThrow(/Excel/);
  });
});

