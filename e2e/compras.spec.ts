/**
 * Compras de ponta a ponta: importa a NF-e da Packster junto com o CT-e do frete,
 * cria o item no catálogo, lança e confere custo unitário e valor no estoque.
 * (1080 sachês: 1825,20 + IPI 177,96 + frete 129,87 = 2133,03 → R$ 1,975028 cada)
 */
import { expect, test } from "@playwright/test";

const FX = "tests/fixtures/nfe";
const SHOTS = process.env.E2E_SHOTS;

test("importar XML, lançar e ver o custo médio no estoque", async ({ page }) => {
  await page.goto("/entrar");
  await page.getByLabel("E-mail").fill("daniel@e2e.test");
  await page.getByLabel("Senha").fill("Guardioes#2026");
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/app$/);

  await page.locator(".side").getByRole("link", { name: "Compras" }).click();
  await page.getByRole("link", { name: "Importar XML" }).click();
  await page.getByLabel("Arquivos XML").setInputFiles([
    `${FX}/35261151904525000192550010000053061739943271-procNFe.xml`,
    `${FX}/35261144914992001371570010171306481171306488.xml`,
  ]);
  await page.getByRole("button", { name: "Importar" }).click();

  // uma nota criada e o frete anexado: vai direto para a nota
  await expect(page.getByRole("heading", { name: /NF 5306.*PACKSTER/ })).toBeVisible();
  await expect(page.locator(".stat", { hasText: "Frete" })).toContainText("129,87");
  await expect(page.locator(".stat", { hasText: "Total da nota" })).toContainText("2.133,03");
  await expect(page.locator(".alert.warn")).toContainText("1 linha(s) ainda sem item");

  const novo = page.locator("section", { has: page.getByRole("heading", { name: "Item novo?" }) });
  await novo.getByRole("button", { name: /Criar 1 item/ }).click();
  // janela: nome sugerido editável, tipo já vem como embalagem (sachê)
  const dlg = page.getByRole("dialog");
  await expect(dlg.getByLabel("Tipo do item da linha 1")).toHaveValue("embalagem");
  await dlg.getByLabel("Nome do item da linha 1").fill("Sachê Packster 100x150 Chapéu Mexicano");
  await dlg.getByRole("button", { name: "Criar e ligar à nota" }).click();
  // item criado e ligado: o aviso e o quadro somem, e a linha já aponta para o item novo
  await expect(novo).toHaveCount(0);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/10-compra-rascunho.png`, fullPage: true });
  await expect(page.locator(".alert.warn")).toHaveCount(0);

  await page.getByRole("button", { name: "Salvar e lançar no estoque" }).click();
  await expect(page.locator(".badge", { hasText: "Lançada" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "R$ 1,975/un" })).toBeVisible();

  await page.goto("/app/estoque");
  const row = page.getByRole("row", { name: /SACH|Sach|sach/ }).first();
  await expect(row).toContainText("1.080");
  await expect(row).toContainText("R$ 1,975/un");
  await expect(row).toContainText("2.133,03");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/11-estoque-custo.png`, fullPage: true });

  // cancelar devolve: estoque zera e a nota fica cancelada
  await page.goBack();
  await page.getByLabel("Motivo do cancelamento").fill("teste e2e");
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Cancelar nota" }).click();
  await expect(page.locator(".badge", { hasText: "Cancelada" })).toBeVisible();

  // painel: a compra cancelada não conta, o lote e a curva aparecem
  await page.locator(".side").getByRole("link", { name: "Painel" }).click();
  await expect(page.getByText(/Pacotes vendidos em /)).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/12-painel.png`, fullPage: true });
});
