/** Planilha de vendas do Mercado Livre: sobe, liga os SKUs dos anúncios, sobe de novo e confere a venda. */
import { expect, test } from "@playwright/test";

test("importar a planilha do Mercado Livre", async ({ page }) => {
  await page.goto("/entrar");
  await page.getByLabel("E-mail").fill("daniel@e2e.test");
  await page.getByLabel("Senha").fill("Guardioes#2026");
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/app$/);
  await page.locator(".side").getByRole("link", { name: "Pedidos" }).click();
  const ml = page.locator("dialog[open] section", { has: page.getByRole("heading", { name: "Vendas do Mercado Livre" }) });
  const send = async () => {
    if (!(await page.locator("dialog[open]").count())) await page.getByRole("button", { name: "Importar vendas" }).click();
    await ml.getByLabel("Planilha de vendas do Mercado Livre").setInputFiles("tests/fixtures/ml/vendas-ml.xlsx");
    await ml.getByRole("button", { name: "Importar planilha" }).click();
  };
  await send();
  await expect(ml.locator(".alert.warn")).toContainText("SKU ainda não ligado");
  for (const [sku, kit] of [["GP-ORIGEM-3UN", "KIT-3 · 3 Blind Boxes · Combo Explorador"], ["GP-ORIGEM-1UN", "KIT-1 · 1 Blind Box"]]) {
    const f = ml.locator("form", { hasText: sku });
    await f.getByLabel("É o produto").selectOption({ label: kit });
    await f.getByRole("button", { name: "Ligar" }).click();
    await expect(page.locator(".toast-tx").last()).toContainText("ligado");
  }
  await page.reload();
  await send();
  await expect(ml.locator(".alert.ok")).toContainText("2 venda(s) nova(s)");
  await page.goto("/app/pedidos?q=2000015985432801");
  await expect(page.getByRole("row", { name: /2000015985432801|Cliente Teste/ }).first()).toContainText(/Entregue/);
});
