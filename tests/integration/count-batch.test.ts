import { beforeEach, describe, expect, it } from "vitest";
import { getItem, listItems } from "@/server/modules/catalog/catalog";
import { seedColecaoOrigem } from "@/server/modules/catalog/seed-origem";
import { countSheet, countStockBatch, listBalances } from "@/server/modules/inventory/inventory";
import { getCompany, listCompanies } from "@/server/modules/organizations/organizations";
import { makeOrg, resetDb } from "../helpers";

beforeEach(resetDb);

describe("contagem em lote", () => {
  it("inventário de abertura: entra com custo, diferença no recontar, tudo ou nada", async () => {
    const o = await makeOrg("Guardiões");
    await seedColecaoOrigem(o.actor);
    const [company] = await listCompanies(o.actor);
    const unit = (await getCompany(o.actor, company.id)).units[0].id;
    const all = await listItems(o.actor);
    const id = (sku: string) => all.find((r) => r.item.sku === sku)!.item.id;
    const bal = async (sku: string) => Number((await listBalances(o.actor)).find((b) => b.itemId === id(sku))?.onHand ?? 0);

    const r = await countStockBatch(o.actor, { unitId: unit, reason: "Inventário de abertura", lines: [
      { itemId: id("PACOTE-ORIGEM"), counted: "12", unitCost: "7,29" },
      { itemId: id("ENVELOPE-ENVIO"), counted: "40", unitCost: "" },        // usa o custo de referência (R$ 1,00)
      { itemId: id("CAIXA-ENVIO"), counted: "", unitCost: "" },            // não contado
    ] });
    expect(r.map((x) => x.sku).sort()).toEqual(["ENVELOPE-ENVIO", "PACOTE-ORIGEM"]);
    expect(await bal("PACOTE-ORIGEM")).toBe(12);
    expect((await getItem(o.actor, id("PACOTE-ORIGEM"))).item.avgCost).toBe("7.290000");
    expect((await getItem(o.actor, id("ENVELOPE-ENVIO"))).item.avgCost).toBe("1.000000");

    // recontagem: 10 pacotes → sai 2 pelo médio; o médio não muda
    await countStockBatch(o.actor, { unitId: unit, reason: "Contagem do mês", lines: [{ itemId: id("PACOTE-ORIGEM"), counted: "10", unitCost: "" }] });
    expect(await bal("PACOTE-ORIGEM")).toBe(10);
    expect((await getItem(o.actor, id("PACOTE-ORIGEM"))).item.avgCost).toBe("7.290000");

    // item sem custo nenhum: recusa e não lança nada (nem o outro da mesma contagem)
    const sheet = await countSheet(o.actor, unit);
    const semCusto = sheet.find((s) => s.avg === null && s.ref === null)!;
    await expect(countStockBatch(o.actor, { unitId: unit, reason: "Teste", lines: [
      { itemId: id("ENVELOPE-ENVIO"), counted: "50", unitCost: "" }, { itemId: semCusto.id, counted: "3", unitCost: "" },
    ] })).rejects.toMatchObject({ code: "validation" });
    expect(await bal("ENVELOPE-ENVIO")).toBe(40);
  });
});

