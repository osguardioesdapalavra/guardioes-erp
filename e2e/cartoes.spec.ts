/** Cartão de crédito: cadastrar, lançar pelo "+ Novo", ver a fatura, pagar a fatura. */
import { expect, test } from "@playwright/test";

const SHOTS = process.env.E2E_SHOTS;

test("cartão: cadastro, compra parcelada pelo + Novo, fatura e pagamento", async ({ page }) => {
  await page.goto("/entrar");
  await page.getByLabel("E-mail").fill("daniel@e2e.test");
  await page.getByLabel("Senha").fill("Guardioes#2026");
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/app$/);

  await page.goto("/app/financeiro/contas");
  await page.getByRole("button", { name: "+ Novo cartão" }).click();
  let dlg = page.locator("dialog[open]");
  await dlg.getByLabel("Limite").fill("5.000,00");
  await dlg.getByLabel("Nome do cartão").fill("Nubank PJ");
  await dlg.getByLabel("Bandeira").selectOption("Mastercard");
  await dlg.getByLabel("Dia de fechamento").selectOption("1");
  await dlg.getByLabel("Dia de vencimento").selectOption("8");
  await expect(dlg.getByText("Melhor dia para comprar")).toContainText("dia 1");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/60-novo-cartao.png` });
  await dlg.getByRole("button", { name: "Salvar" }).click();
  await expect(page.getByRole("row", { name: /Nubank PJ/ })).toBeVisible();

  // "+ Novo" no menu lateral → Despesa no cartão
  await page.locator(".new-menu > summary").click();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/61-menu-novo.png` });
  await page.locator(".new-menu").getByRole("link", { name: /Despesa no cartão/ }).click();
  dlg = page.locator("dialog[open]");
  await expect(dlg.getByRole("heading", { name: "Despesa no cartão" })).toBeVisible();
  await dlg.getByLabel("Valor", { exact: true }).fill("1.200,00");
  await dlg.getByLabel("Descrição").fill("Impressora Snapmaker U1");
  await dlg.getByLabel("Parcelas").selectOption("3");
  await dlg.getByRole("button", { name: "Ontem" }).click();
  await dlg.getByLabel("Categoria").selectOption("Equipamentos");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/62-despesa-cartao.png` });
  await dlg.getByRole("button", { name: "Lançar na fatura" }).click();
  await expect(page.locator(".toast-tx").last()).toContainText("3 faturas");
  await page.keyboard.press("Escape");

  // a fatura no topo do financeiro e a tela da fatura
  await page.locator(".card-tile", { hasText: "Nubank PJ" }).click();
  await expect(page.locator(".inv-pill")).toContainText("Nubank PJ");
  await expect(page.getByRole("row", { name: /Impressora Snapmaker U1 \(1\/3\)/ })).toBeVisible();
  await expect(page.locator(".inv-stat", { hasText: "Valor da fatura" })).toContainText("400,00");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/63-fatura.png`, fullPage: true });

  await page.getByRole("button", { name: "✓✓ Pagar fatura" }).click();
  dlg = page.locator("dialog[open]");
  await expect(dlg.getByLabel("Valor pago")).toHaveValue("400,00");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/64-pagar-fatura.png` });
  await dlg.getByRole("button", { name: "Pagar", exact: true }).click();
  await expect(page.locator(".inv-stat", { hasText: "Situação" })).toContainText("Fatura paga");
});
