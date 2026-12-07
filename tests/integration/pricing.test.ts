/** Formação de preço (07/12): cenário real a partir do sistema, cenários salvos isolados por organização e por permissão. */
import { beforeEach, describe, expect, it } from "vitest";
import { seedColecaoOrigem } from "@/server/modules/catalog/seed-origem";
import { archiveScenario, pricingPage, productionCosts, saveScenario } from "@/server/modules/pricing/pricing";
import { table } from "@/server/modules/pricing/calc";
import { adminSql, makeOrg, resetDb } from "../helpers";

beforeEach(resetDb);

describe("formação de preço", () => {
  it("monta o cenário real com kits, canais e custos; salva, renomeia, padrão e exclui sem mexer em dados reais", async () => {
    const o = await makeOrg("Guardiões");
    await seedColecaoOrigem(o.actor);
    const base = await productionCosts(o.actor);
    expect(base.scenario.offers.length).toBeGreaterThan(0);
    expect(base.scenario.offers.map((x) => x.packs)).toContain(1);
    expect(base.scenario.rates.taxPct).toBe(8.08);
    expect(base.scenario.costs.failPct).toBeGreaterThanOrEqual(10);
    expect(base.scenario.channels.map((c) => c.key)).toEqual(expect.arrayContaining(["site", "mercado_livre", "shopee", "revenda"]));
    const cells = table(base.scenario, base.scenario.offers[0].key);
    expect(cells.length).toBeGreaterThan(3);

    const data = structuredClone(base.scenario);
    data.costs.filamentKg = 140;
    const a = await saveScenario(o.actor, { name: "Filamento a 140", data, main: true });
    await expect(saveScenario(o.actor, { name: "filamento A 140", data })).rejects.toMatchObject({ code: "validation" });
    const b = await saveScenario(o.actor, { name: "ML só kits", data, main: true });
    let page = await pricingPage(o.actor);
    expect(page.scenarios.map((s) => [s.name, s.isMain])).toEqual([["ML só kits", true], ["Filamento a 140", false]]);
    expect(page.scenarios[1].data!.costs.filamentKg).toBe(140);
    await saveScenario(o.actor, { id: a.id, name: "Filamento caro", data });
    await archiveScenario(o.actor, b.id);
    page = await pricingPage(o.actor);
    expect(page.scenarios.map((s) => s.name)).toEqual(["Filamento caro"]);

    // outra organização não vê; dados inválidos são recusados
    const x = await makeOrg("Outra");
    expect((await pricingPage(x.actor)).scenarios).toHaveLength(0);
    await expect(archiveScenario(x.actor, a.id)).rejects.toMatchObject({ code: "not_found" });
    await expect(saveScenario(o.actor, { name: "ruim", data: { ...data, rates: { ...data.rates, taxPct: 150 } } })).rejects.toMatchObject({ code: "validation" });

    const admin = adminSql();
    const audits = await admin`select action from erp.audit_log where action like 'pricing.%' order by id`;
    expect(audits.map((r) => r.action)).toEqual(["pricing.scenario.create", "pricing.scenario.create", "pricing.scenario.update", "pricing.scenario.archive"]);
  });
});
