/** Formação de preço: custos reais em Produção, simulação por canal, cenário salvo. */
import { expect, test } from "@playwright/test";

const SHOTS = process.env.E2E_SHOTS;

test("custos de produção e simulador de preço por canal", async ({ page }) => {
  await page.goto("/entrar");
  await page.getByLabel("E-mail").fill("daniel@e2e.test");
  await page.getByLabel("Senha").fill("Guardioes#2026");
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/app$/);

  // mão de obra pelo salário: R$ 2.500 + 36,4% ÷ 176 h = R$ 19,38/h; 2 min de limpeza + 1 de embalagem
  await page.goto("/app/producao/fichas");
  await page.getByLabel("Salário do funcionário (R$/mês)").fill("2.500");
  await expect(page.getByText("R$ 19,38/hora")).toBeVisible();
  await page.getByLabel("Limpeza por figura (min)").fill("2");
  await page.getByLabel("Embalagem por pacote (min)").fill("1");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/59-mao-de-obra.png`, fullPage: true });
  await page.locator("form", { has: page.getByLabel("Salário do funcionário (R$/mês)") }).getByRole("button", { name: "Salvar" }).click();
  await expect(page.locator(".toast-tx").last()).toBeVisible();

  await page.goto("/app/producao/custos");
  await expect(page.getByRole("heading", { name: "Do que é feito o custo de um pacote" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "Limpeza (2 min)" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Mão de obra" })).toBeVisible();
  await expect(page.getByText("R$ 0,97").first()).toBeVisible();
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
