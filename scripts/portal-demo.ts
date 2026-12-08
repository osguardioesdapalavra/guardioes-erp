/**
 * Só para desenvolvimento: prepara um banco local para ver o Portal do Lojista funcionando
 * (organização "Guardiões da Palavra", catálogo da Coleção Origem, estoque e itens no portal).
 * Uso: DATABASE_URL=<banco local> npx tsx scripts/portal-demo.ts
 */
import { inScope } from "@/server/db/client";
import { sql } from "drizzle-orm";
import { createUser } from "@/server/modules/identity/identity";
import { createOrganization, getCompany, listCompanies } from "@/server/modules/organizations/organizations";
import { seedColecaoOrigem } from "@/server/modules/catalog/seed-origem";
import { listItems } from "@/server/modules/catalog/catalog";
import { moveStock } from "@/server/modules/inventory/inventory";

async function main() {
  if (process.env.NODE_ENV === "production") throw new Error("só para desenvolvimento");
  const u = await inScope({}, (tx) => createUser(tx, { name: "Daniel Tavares", email: "daniel@demo.local", password: "Guardioes#2026" }));
  const org = await createOrganization(u!.id, { name: "Guardiões da Palavra",
    company: { legalName: "Guardiões da Palavra LTDA", cnpj: null, taxRegime: "simples_nacional", uf: "SC", city: "Itajaí" }, unitName: "Ateliê" });
  const actor = { userId: u!.id, orgId: org.orgId };
  await seedColecaoOrigem(actor);
  const [company] = await listCompanies(actor);
  const { units } = await getCompany(actor, company.id);
  const all = await listItems(actor);
  const pack = all.find((r) => r.item.sku === "PACOTE-ORIGEM")!.item.id;
  await moveStock(actor, { itemId: pack, unitId: units[0].id, kind: "entrada", qty: 600, reason: "demo" });
  await inScope({ orgId: org.orgId, userId: u!.id }, async (tx) => {
    await tx.execute(sql`update erp.items set portal_visible = true, suggested_retail = 49.90,
      portal_blurb = case sku when 'KIT-1' then 'Um pacotinho surpresa' when 'KIT-3' then 'Combo com 3 pacotinhos' else portal_blurb end
      where sku in ('KIT-1','KIT-3')`);
    await tx.execute(sql`update erp.companies set pix_key = 'pix@guardioes.com.br'`);
  });
  console.log(JSON.stringify({ orgId: org.orgId, login: "daniel@demo.local / Guardioes#2026" }));
  process.exit(0);
}
main().catch((e) => { console.error(e); process.exit(1); });
