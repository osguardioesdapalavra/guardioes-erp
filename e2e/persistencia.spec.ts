/**
 * Roda DEPOIS de reiniciar o servidor (npm run test:e2e cuida disso):
 * os dados criados no fluxo continuam lá e a sessão antiga exige novo login só se expirou.
 */
import { expect, test } from "@playwright/test";

test("dados persistem após reiniciar a aplicação", async ({ page }) => {
  await page.goto("/entrar");
  await page.getByLabel("E-mail").fill("daniel@e2e.test");
  await page.getByLabel("Senha").fill("Guardioes#2026");
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/app$/);
  await expect(page.locator(".org-pill b")).toHaveText("Guardiões da Palavra");
  await page.goto("/app/empresas");
  for (const n of ["Daniel Tavares Ltda", "Tutty & Jope Comércio", "Criada pela API Ltda"]) {
    await expect(page.getByRole("link", { name: n })).toBeVisible();
  }
  await page.goto("/app/equipe");
  await expect(page.getByText("Ana Operadora", { exact: true })).toBeVisible();
  await page.goto("/app/estoque");
  await expect(page.getByRole("row", { name: /PLA-AZUL-1KG/ }).first()).toContainText("910 g");   // 380 g + rolo de 1000 g − bandeja de 470 g (producao.spec)
});

test("senha errada não entra", async ({ page }) => {
  await page.goto("/entrar");
  await page.getByLabel("E-mail").fill("daniel@e2e.test");
  await page.getByLabel("Senha").fill("errada-12345");
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page.locator(".alert.error")).toHaveText("E-mail ou senha incorretos.");
});

