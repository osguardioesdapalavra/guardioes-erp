/** Consignado (ponto, remessa, acerto) → a receber no financeiro → baixa. */
import { expect, test } from "@playwright/test";

test("consignado gera venda e a receber; baixa no financeiro", async ({ page }) => {
  await page.goto("/entrar");
  await page.getByLabel("E-mail").fill("daniel@e2e.test");
  await page.getByLabel("Senha").fill("Guardioes#2026");
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/app$/);

  await page.goto("/app/estoque");
  await page.getByRole("button", { name: "Movimentar", exact: true }).click();
  const mov = page.locator("dialog[open]");
  await mov.getByLabel("Item").selectOption({ label: "PACOTE-ORIGEM · Pacote surpresa · Coleção Origem (un)" });
  await mov.getByLabel("Unidade").selectOption({ label: "Unidade principal" });
  await mov.getByLabel("Tipo").selectOption("entrada");
  await mov.getByLabel("Quantidade").fill("30");
  await mov.getByLabel("Motivo").fill("Caixa para consignado");
  await mov.getByRole("button", { name: "Registrar" }).click();
  await expect(page.locator(".toast-tx").last()).toBeVisible();

  await page.keyboard.press("Escape");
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
  await expect(page.locator(".toast-tx").last()).toContainText("Remessa registrada");

  await page.reload();
  const acerto = page.locator("section", { has: page.getByRole("heading", { name: "Acerto / visita" }) });
  await acerto.getByLabel("Sobrou de PACOTE-ORIGEM").fill("10");
  await acerto.getByLabel("Recolhido volta para / reposição sai de").selectOption({ label: "Unidade principal" });
  await acerto.getByRole("button", { name: "Registrar acerto" }).click();
  await expect(page.locator(".toast-tx").last()).toContainText("20 vendido(s), R$ 598,00 a receber");

  await page.locator(".side").getByRole("link", { name: "Financeiro" }).click();
  await expect(page.getByRole("heading", { name: "Caixa projetado" })).toBeVisible();
  await expect(page.locator("svg.chart.fin").first()).toBeVisible();
  await page.getByRole("navigation", { name: "Financeiro" }).getByRole("link", { name: "Lançamentos" }).click();
  await page.getByLabel("Buscar").fill("Shalom");
  await page.getByRole("button", { name: "Filtrar" }).click();
  const row = page.getByRole("row", { name: /Livraria Shalom/ });
  await expect(row).toContainText("R$ 598,00");
  await expect(row).toContainText("A vencer");
  await row.getByRole("checkbox").check();
  const bar = page.locator(".bulk-bar");
  await expect(bar).toContainText("1 marcado(s)");
  await bar.locator("select[name=accountId]").selectOption({ label: "Banco" });
  await bar.getByRole("button", { name: "Dar baixa nos marcados" }).click();
  await expect(page.getByRole("row", { name: /Livraria Shalom/ })).toContainText("Recebido");
  await expect(bar).toHaveCount(0);

  // despesa nova pela janela, já paga, e saque do Mercado Pago para o banco
  await page.getByRole("button", { name: "+ Despesa" }).click();
  const dlg = page.locator("dialog[open]");
  await dlg.getByLabel("Descrição").fill("Energia elétrica");
  await dlg.getByLabel("Categoria").selectOption("Outras despesas");
  await dlg.getByLabel("Valor (R$)").fill("180,00");
  await dlg.getByLabel("Já foi pago").check();
  await dlg.getByLabel("Forma de pagamento").selectOption("Pix");
  await dlg.getByRole("button", { name: "Lançar" }).click();
  await expect(page.locator(".toast-tx").last()).toContainText("Lançamento criado");
  await expect(page.locator("dialog[open]")).toHaveCount(0);   // deu certo: a janela fecha sozinha
  await page.getByRole("link", { name: "Limpar filtros" }).click();
  await expect(page.getByRole("row", { name: /Energia elétrica/ })).toContainText("Pago");

  await page.getByRole("button", { name: "Transferir entre contas" }).click();
  const tr = page.locator("dialog[open]");
  await tr.getByLabel("Valor (R$)").fill("100");
  await tr.getByRole("button", { name: "Transferir" }).click();
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await page.locator(".acc-card", { hasText: "Banco" }).click();
  await expect(page.getByRole("heading", { name: "Extrato · Banco" })).toBeVisible();
  await expect(page.getByRole("row", { name: /Transferência de Mercado Pago/ })).toContainText("+ R$ 100,00");
  await expect(page.getByRole("row", { name: /Energia elétrica/ })).toContainText("− R$ 180,00");
});
