import { beforeEach, describe, expect, it } from "vitest";
import { seedColecaoOrigem } from "@/server/modules/catalog/seed-origem";
import { exportOrgBackup } from "@/server/modules/admin/backup";
import { makeOrg, resetDb } from "../helpers";

beforeEach(resetDb);

describe("backup da organização", () => {
  it("traz só os dados da própria organização e deixa segredos de fora", async () => {
    const a = await makeOrg("Guardiões");
    const b = await makeOrg("Outra");
    await seedColecaoOrigem(a.actor);
    await seedColecaoOrigem(b.actor);
    const bk = await exportOrgBackup(a.actor);
    expect(bk.organizacao.name).toBe("Guardiões");
    expect(bk.tabelas.items.length).toBeGreaterThan(10);
    expect(bk.tabelas.items.every((r) => (r as { org_id: string }).org_id === a.actor.orgId)).toBe(true);
    expect(bk.tabelas).not.toHaveProperty("invitations");
    expect(bk.tabelas).toHaveProperty("fin_entries");
  });
});

