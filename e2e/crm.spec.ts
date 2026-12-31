/** CRM: prospect, registrar visita em segundos (celular), Hoje e ficha do ponto. */
import { expect, test } from "@playwright/test";

const SHOTS = process.env.E2E_SHOTS;

test("CRM: prospect, visita com contagem e tela Hoje", async ({ page }) => {
  await page.goto("/entrar");
  await page.getByLabel("E-mail").fill("daniel@e2e.test");
  await page.getByLabel("Senha").fill("Guardioes#2026");
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/app$/);

  await page.goto("/app/crm/prospeccao?novo=1");
  const dlg = page.locator("dialog[open]");
  await dlg.getByLabel("Nome da loja").fill("Livraria Shalom");
  await dlg.getByLabel("Quem atende / decide").fill("Marta");
  await dlg.getByLabel("WhatsApp").fill("(47) 98888-1111");
  await dlg.getByLabel("Rua").fill("Rua XV de Novembro");
  await dlg.getByLabel("Número").fill("100");
  await dlg.getByLabel("Cidade").fill("Blumenau");
  await dlg.getByRole("button", { name: "Adicionar" }).click();
  await expect(page.locator(".crm-card", { hasText: "Livraria Shalom" })).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/70-crm-prospeccao.png`, fullPage: true });

  // registrar a 1ª visita: resultado num toque e próxima ação
  await page.locator(".crm-card", { hasText: "Livraria Shalom" }).getByRole("button", { name: "Registrar" }).click();
  const v = page.locator("dialog[open]");
  await v.locator(".result-opt", { hasText: "Vai pedir" }).click();
  await v.getByLabel("O que aconteceu").fill("Gostou da caixa de balcão, quer amostra.");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/71-crm-visita.png` });
  await v.getByRole("button", { name: "Registrar" }).click();
  await expect(page.locator(".toast-tx", { hasText: "Visita registrada" })).toBeVisible();
  await expect(page.locator(".crm-col", { hasText: "Em contato" }).locator(".crm-card", { hasText: "Livraria Shalom" })).toBeVisible();

  // ficha do ponto com a linha do tempo
  await page.getByRole("link", { name: "Livraria Shalom" }).click();
  await expect(page.getByRole("heading", { name: "Livraria Shalom" })).toBeVisible();
  await expect(page.locator(".crm-timeline")).toContainText("Visita · Vai pedir");
  await expect(page.getByText("Fechar o pedido")).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/72-crm-ficha.png`, fullPage: true });

  // Hoje: celular
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/app/crm");
  await expect(page.getByRole("heading", { name: "Hoje", exact: true })).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/73-crm-hoje-celular.png`, fullPage: true });
});
