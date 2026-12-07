/** Formação de preço: custos reais em Produção, simulação por canal, cenário salvo. */
import { expect, test } from "@playwright/test";

const SHOTS = process.env.E2E_SHOTS;

test("custos de produção e simulador de preço por canal", async ({ page }) => {
  await page.goto("/entrar");
  await page.getByLabel("E-mail").fill("daniel@e2e.test");
  await page.getByLabel("Senha").fill("Guardioes#2026");
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/app$/);

  await page.goto("/app/producao/custos");
  await expect(page.getByRole("heading", { name: "Do que é feito o custo de um pacote" })).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/60-producao-custos.png`, fullPage: true });

  await page.getByRole("link", { name: "Simular preço de venda →" }).click();
  await expect(page).toHaveURL(/\/app\/financeiro\/preco$/);
  await expect(page.getByRole("heading", { name: "3. Preço por canal" })).toBeVisible();
  const mlPrice = page.getByLabel("Preço Mercado Livre");
  await mlPrice.fill("29,90");
  await page.getByLabel("Valor da hora").fill("30");
  await expect(page.getByText("alterado, não salvo")).toBeVisible();
  await expect(page.locator(".sim-insights li").first()).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/61-formacao-preco.png`, fullPage: true });

  await page.getByRole("button", { name: "Salvar como novo…" }).click();
  await page.getByLabel("Nome do cenário").fill("Hora a R$ 30");
  await page.getByRole("button", { name: "Salvar", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Cenário “Hora a R$ 30” salvo." })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("combobox", { name: "Cenário" })).toHaveValue(/.+/);
  await expect(page.getByLabel("Valor da hora")).toHaveValue("30");
  await page.getByRole("button", { name: "3 pacotes" }).click();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/62-preco-3-pacotes.png`, fullPage: true });
});
