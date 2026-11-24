/** Consignado (ponto, remessa, acerto) → a receber no financeiro → baixa. */
import { expect, test } from "@playwright/test";

test("consignado gera venda e a receber; baixa no financeiro", async ({ page }) => {
  await page.goto("/entrar");
  await page.getByLabel("E-mail").fill("daniel@e2e.test");
  await page.getByLabel("Senha").fill("Guardioes#2026");
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/app$/);

  await page.goto("/app/estoque");
  const mov = page.locator("section", { has: page.getByRole("heading", { name: "Movimentar" }) });
  await mov.getByLabel("Item").selectOption({ label: "PACOTE-ORIGEM · Pacote surpresa · Coleção Origem (un)" });
  await mov.getByLabel("Unidade").selectOption({ label: "Unidade principal" });
  await mov.getByLabel("Tipo").selectOption("entrada");
  await mov.getByLabel("Quantidade").fill("30");
  await mov.getByLabel("Motivo").fill("Caixa para consignado");
  await mov.getByRole("button", { name: "Registrar" }).click();
  await expect(mov.locator(".alert.ok")).toBeVisible();

  await page.locator(".side").getByRole("link", { name: "Consignado" }).click();
  await page.getByRole("link", { name: "Novo ponto" }).click();
  await page.getByLabel("Nome do ponto").fill("Livraria Shalom");
  await page.getByLabel("Paga quantos dias depois do acerto").fill("15");
  await page.getByRole("button", { name: "Cadastrar ponto" }).click();
  await expect(page.getByRole("heading", { name: "Livraria Shalom" })).toBeVisible();

  const ship = page.locator("section", { has: page.getByRole("heading", { name: "Remessa (levar pacotes)" }) });
  await ship.getByLabel("Sai de").selectOption({ label: "Unidade principal" });
  await ship.getByLabel("PACOTE-ORIGEM · Pacote surpresa · Coleção Origem", { exact: true }).fill("30");
  await ship.getByRole("button", { name: "Registrar remessa" }).click();
  await expect(ship.locator(".alert.ok")).toContainText("Remessa registrada");

  await page.reload();
  const acerto = page.locator("section", { has: page.getByRole("heading", { name: "Acerto / visita" }) });
  await acerto.getByLabel("Sobrou de PACOTE-ORIGEM").fill("10");
  await acerto.getByLabel("Recolhido volta para / reposição sai de").selectOption({ label: "Unidade principal" });
  await acerto.getByRole("button", { name: "Registrar acerto" }).click();
  await expect(acerto.locator(".alert.ok")).toContainText("20 vendido(s), R$ 598,00 a receber");

  await page.locator(".side").getByRole("link", { name: "Financeiro" }).click();
  const row = page.getByRole("row", { name: /Livraria Shalom/ });
  await expect(row).toContainText("R$ 598,00");
  await row.getByRole("checkbox").check();
  await page.getByLabel("Conta", { exact: true }).selectOption({ label: "Banco" });
  await page.getByRole("button", { name: "Dar baixa nos marcados" }).click();
  await expect(page.locator(".alert.ok")).toContainText("Baixa feita");
  await page.getByRole("link", { name: "Liquidados" }).click();
  await expect(page.getByRole("row", { name: /Livraria Shalom/ })).toContainText("R$ 598,00");
});

