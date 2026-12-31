/** Vendedor: entra direto no CRM, vê só a carteira dele, tira pedido pelo celular e não acessa o resto do ERP. */
import { expect, test } from "@playwright/test";
import postgres from "postgres";

const SHOTS = process.env.E2E_SHOTS;

test("vendedor: só o CRM e a própria carteira", async ({ page }) => {
  const sql = postgres((process.env.TEST_DATABASE_ADMIN_URL ?? process.env.TEST_DATABASE_OWNER_URL)!, { max: 1, onnotice: () => {} });
  // login do vendedor (mesma senha do e2e), cadastro de vendedor ligado e um cliente na carteira dele
  const [org] = await sql`select o.id from erp.organizations o order by o.created_at limit 1`;
  await sql`insert into erp.users (email, name, password_hash, email_verified_at)
    select 'joao@e2e.test', 'João Vendedor', password_hash, now() from erp.users where email = 'daniel@e2e.test' on conflict do nothing`;
  const [u] = await sql`select id from erp.users where email = 'joao@e2e.test'`;
  await sql`insert into erp.memberships (org_id, user_id, role_id)
    select ${org.id}, ${u.id}, id from erp.roles where org_id = ${org.id} and key = 'vendedor' on conflict do nothing`;
  const [s] = await sql`insert into erp.sellers (org_id, name, kind, user_id) values (${org.id}, 'João Vendedor', 'externo', ${u.id}) returning id`;
  await sql`insert into erp.customers (org_id, person, name, trade_name, city, uf, reseller, seller_id, price_table_id)
    values (${org.id}, 'pj', 'Papelaria Arco-Íris', 'Papelaria Arco-Íris', 'Itajaí', 'SC', true, ${s.id},
      (select id from erp.price_tables where org_id = ${org.id} and is_default limit 1))`;
  await sql.end();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/entrar");
  await page.getByLabel("E-mail").fill("joao@e2e.test");
  await page.getByLabel("Senha").fill("Guardioes#2026");
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/app\/crm$/);
  await expect(page.getByRole("navigation", { name: "CRM" }).getByRole("link", { name: "Meus pedidos" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Carteira" })).toHaveCount(0);

  // prospecção: só a carteira dele (a Livraria Shalom do Daniel não aparece)
  await page.goto("/app/crm/prospeccao");
  await expect(page.getByText("Livraria Shalom")).toHaveCount(0);

  // tirar pedido: preço pela tabela do cliente, vai ao escritório como rascunho
  await page.goto("/app/crm/pedidos");
  await page.getByLabel("Cliente", { exact: true }).selectOption({ label: "Papelaria Arco-Íris · Itajaí-SC" });
  await page.locator(".vo-items li").first().getByRole("button", { name: /^Mais / }).click();
  await page.locator(".vo-items li").first().getByRole("button", { name: /^Mais / }).click();
  await expect(page.locator(".vo-total b")).toContainText("R$");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/74-vendedor-pedido-celular.png`, fullPage: true });
  await page.getByRole("button", { name: "Enviar pedido ao escritório" }).click();
  await expect(page.getByText(/enviado ao escritório/)).toBeVisible();
  await expect(page.locator(".crm-item", { hasText: "Papelaria Arco-Íris" }).getByText("Aguardando o escritório")).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/75-vendedor-meus-pedidos.png`, fullPage: true });

  // fora do CRM: sem acesso, mesmo digitando o endereço
  for (const p of ["/app/pedidos", "/app/clientes", "/app/financeiro", "/app/comercial"]) {
    await page.goto(p);
    await expect(page.getByText("Seu papel não dá acesso a esta área")).toBeVisible();
  }
  await page.goto("/app/crm/vendas");
  await expect(page.getByRole("heading", { name: "Minhas vendas" })).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/76-vendedor-minhas-vendas.png`, fullPage: true });
});
