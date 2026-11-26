/**
 * Produção de ponta a ponta (números da Ester, 17/11): A1 a R$ 4.607,09 / 3000 h + 200 W × R$ 0,34/kWh;
 * bandeja de 42 peças, 49 h, 470 g, 38 boas → custo dividido pelas peças boas, sem linha de falha.
 * Depois embala 3 pacotes e confere o painel (produção e margem).
 */
import { expect, test } from "@playwright/test";

const SHOTS = process.env.E2E_SHOTS;

test("impressora, ficha, bandeja, embalagem e painel", async ({ page }) => {
  await page.goto("/entrar");
  await page.getByLabel("E-mail").fill("daniel@e2e.test");
  await page.getByLabel("Senha").fill("Guardioes#2026");
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/app$/);

  // filamento com custo: 1 kg a R$ 117,87
  // material com custo, tudo na Unidade principal: 1 kg de filamento a R$ 117,87, sachês e fichas
  for (const [label, qty, cost] of [["PLA-AZUL-1KG · PLA Azul 1 kg (g)", "1000", "0,11787"],
    ["SACHE-100X150 · Sachê 3 soldas 100 × 150 mm (un)", "10", "1,975028"], ["FICHA-PERSONAGEM · Ficha / panfleto do personagem (un)", "10", "1,38"]]) {
    await page.goto("/app/estoque");
    await page.getByRole("button", { name: "Movimentar", exact: true }).click();
    const mov = page.locator("dialog[open]");
    await mov.getByLabel("Item").selectOption({ label });
    await mov.getByLabel("Unidade").selectOption({ label: "Unidade principal" });
    await mov.getByLabel("Tipo").selectOption("entrada");
    await mov.getByLabel("Quantidade").fill(qty);
    await mov.getByLabel("Custo unit. (entrada)").fill(cost);
    await mov.getByLabel("Motivo").fill("Compra para produção");
    await mov.getByRole("button", { name: "Registrar" }).click();
    await expect(mov.locator(".alert.ok")).toBeVisible();
  }

  await page.keyboard.press("Escape");   // fecha a janela de movimentar
  await page.locator(".side").getByRole("link", { name: "Produção" }).click();
  await page.getByRole("link", { name: "Impressoras e fichas" }).first().click();
  const params = page.locator("section", { has: page.getByRole("heading", { name: "Parâmetros da fábrica" }) });
  await params.getByLabel("Energia (R$ por kWh)").fill("0,34");
  await params.getByRole("button", { name: "Salvar" }).click();
  await expect(params.locator(".alert.ok")).toBeVisible();

  await page.getByText("+ Nova impressora").click();
  const nova = page.locator("form", { has: page.getByRole("button", { name: "Cadastrar impressora" }) });
  await nova.getByLabel("Nome").fill("A1 #1");
  await nova.getByLabel("Modelo").fill("Bambu Lab A1");
  await nova.getByLabel("Preço pago (R$)").fill("4.607,09");
  await nova.getByRole("button", { name: "Cadastrar impressora" }).click();
  await expect(page.getByRole("cell", { name: /R\$ 1,6037/ })).toBeVisible();

  const ficha = page.locator("section", { has: page.getByRole("heading", { name: "Fichas técnicas" }) });
  const pecaId = await ficha.getByLabel("Peça", { exact: true }).inputValue();
  await ficha.getByLabel("Filamento padrão").selectOption({ label: "PLA-AZUL-1KG" });
  await ficha.getByLabel("Impressora padrão").selectOption({ label: "A1 #1" });
  await ficha.getByLabel("Peças na bandeja").fill("42");
  await ficha.getByLabel("Horas da bandeja").fill("49");
  await ficha.getByLabel("Gramas da bandeja").fill("470");
  await ficha.getByLabel("Costumam sair boas").fill("38");
  await ficha.getByRole("button", { name: "Salvar ficha" }).click();
  await expect(ficha.getByText(/^1 de \d+ peças com ficha/)).toBeVisible();
  await expect(ficha.getByRole("cell", { name: /R\$ 3,5/ }).first()).toBeVisible();   // estimativa por peça boa

  // bandeja real: 38 boas de 42
  await page.goto("/app/producao");
  await page.getByRole("button", { name: "Apontar bandeja" }).click();
  const band = page.locator("dialog[open]");
  await band.getByLabel("Peça impressa").selectOption(pecaId);
  await band.getByLabel("Peças na bandeja").fill("42");
  await band.getByLabel("Saíram boas").fill("38");
  await band.getByLabel("Gramas do filamento 1").fill("470");
  await band.getByLabel("Horas").fill("49");
  await band.getByLabel("Unidade").selectOption({ label: "Unidade principal" });
  await band.getByRole("button", { name: "Lançar bandeja" }).click();
  await expect(band.locator(".alert.ok")).toBeVisible();
  await band.getByRole("button", { name: "Fechar" }).click();

  // embala 3 pacotes com 3 dessas peças
  await page.getByRole("button", { name: "Embalar pacotes" }).click();
  const emb = page.locator("dialog[open]");
  await emb.getByLabel("Quantos pacotes").fill("3");
  await emb.getByLabel("Unidade").selectOption({ label: "Unidade principal" });
  await emb.locator("input[name=pickQty]").first().fill("3");   // a única figura em estoque é a que acabou de sair
  await emb.getByRole("button", { name: "Lançar embalagem" }).click();
  await expect(emb.locator(".alert.ok")).toBeVisible();
  await emb.getByRole("button", { name: "Fechar" }).click();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/13-producao.png`, fullPage: true });

  await page.locator(".side").getByRole("link", { name: "Painel" }).click();
  const prod = page.locator("section.card", { has: page.getByRole("heading", { name: "Produção", exact: true }) });
  await expect(prod.locator(".tile").nth(0)).toContainText("38");
  await expect(prod.locator(".tile").nth(1)).toContainText("9,5%");
  await expect(page.getByRole("heading", { name: "Margem por produto" })).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/14-painel-completo.png`, fullPage: true });
});
