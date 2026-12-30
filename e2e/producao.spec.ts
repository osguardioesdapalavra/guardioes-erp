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
    await mov.locator("label.choice", { hasText: "Entrada" }).click();
    await mov.getByLabel("Quantidade").fill(qty);
    await mov.getByLabel("Custo unitário (opcional)").fill(cost);
    await mov.getByLabel("Motivo").fill("Compra para produção");
    await mov.getByRole("button", { name: "Registrar" }).click();
    await expect(page.locator(".toast-tx").last()).toBeVisible();
  }

  await page.keyboard.press("Escape");   // fecha a janela de movimentar
  await page.locator(".side").getByRole("link", { name: "Produção" }).click();
  await page.getByRole("navigation", { name: "Produção" }).getByRole("link", { name: "Cadastros" }).click();
  const params = page.locator("section", { has: page.getByRole("heading", { name: "Parâmetros da fábrica" }) });
  await params.getByLabel("Energia (R$ por kWh)").fill("0,34");
  await params.getByRole("button", { name: "Salvar" }).click();
  await expect(page.locator(".toast-tx").last()).toBeVisible();

  await page.getByText("+ Nova impressora").click();
  const nova = page.locator("form", { has: page.getByRole("button", { name: "Cadastrar impressora" }) });
  await nova.getByLabel("Nome").fill("A1 #1");
  await nova.getByLabel("Modelo").fill("Bambu Lab A1");
  await nova.getByLabel("Preço pago (R$)").fill("4.607,09");
  await nova.getByRole("button", { name: "Cadastrar impressora" }).click();
  await expect(page.getByRole("cell", { name: /R\$ 1,6037/ })).toBeVisible();

  // ficha técnica numa janela: cada cor da AMS é uma linha (aqui, uma cor só) com opção B
  const fichas = page.locator("section", { has: page.getByRole("heading", { name: "Fichas técnicas" }) });
  await fichas.getByRole("button", { name: "+ Nova ficha" }).click();
  const ficha = page.locator("dialog[open]");
  const pecaId = await ficha.getByLabel("Peça", { exact: true }).inputValue();
  await ficha.getByLabel("Máquina").selectOption({ label: "A1 #1" });
  // lista com busca: digita um pedaço e escolhe
  await ficha.getByLabel("Filamento da cor 1").fill("azul 1");
  await expect(page.getByRole("listbox").getByRole("option")).toHaveCount(1);
  await page.getByRole("listbox").getByRole("option", { name: "PLA Azul 1 kg" }).click();
  await expect(ficha.getByLabel("Filamento da cor 1")).toHaveValue("PLA Azul 1 kg");
  await ficha.getByLabel("Gramas da cor 1").fill("470");
  await ficha.getByLabel("Cor ou parte 1").fill("azul · corpo");
  await ficha.getByLabel("Peças na bandeja").fill("42");
  await ficha.getByLabel("Horas da bandeja").fill("49");
  await ficha.getByLabel("Costumam sair boas").fill("38");
  await ficha.getByRole("button", { name: "Salvar ficha" }).click();
  await expect(fichas.getByText(/^1 de \d+ peças com ficha/)).toBeVisible();
  await expect(fichas.getByRole("cell", { name: /R\$ 3,5/ }).first()).toBeVisible();   // estimativa por peça boa
  await expect(fichas.getByText(/azul · corpo/)).toBeVisible();

  // o plano emite a OP; a folha diz o que carregar na máquina
  await page.getByRole("navigation", { name: "Produção" }).getByRole("link", { name: "Plano e OPs" }).click();
  await page.getByRole("button", { name: "Nova OP" }).click();
  const opd = page.locator("dialog[open]");
  await opd.getByLabel("Peça", { exact: true }).selectOption(pecaId);
  await opd.getByLabel("Peças boas a produzir").fill("38");
  await opd.getByRole("button", { name: "Emitir OP" }).click();
  await expect(page.locator("h1")).toContainText("OP-0001");
  const load = page.locator("section", { has: page.getByRole("heading", { name: /Carregar na máquina/ }) });
  await expect(load.getByRole("row", { name: /PLA Azul 1 kg/ })).toContainText("470");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/12-op.png`, fullPage: true });

  // o operador inicia a bandeja da OP (vem preenchida pela ficha) e finaliza: 38 boas de 42
  await page.getByRole("button", { name: "Iniciar bandeja desta OP" }).click();
  const band = page.locator("dialog[open]");
  await band.getByLabel("Peças nesta bandeja").fill("42");
  await expect(band.getByLabel("Gramas do filamento 1")).toHaveValue("470");
  await expect(band.getByLabel("Tempo previsto (horas)")).toHaveValue("49");
  await band.getByLabel("Unidade").selectOption({ label: "Unidade principal" });
  await band.getByRole("button", { name: "Iniciar impressão" }).click();
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await page.goto("/app/producao");   // esteira: passo 1 mostra as máquinas
  const maq = page.locator("#imprimir");
  await expect(maq).toContainText("A1 #1");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/12b-na-maquina.png`, fullPage: true });
  await maq.getByRole("button", { name: "Finalizar" }).click();
  const fin = page.locator("dialog[open]");
  await fin.getByRole("radio", { name: /Parte falhou/ }).click();
  await expect(fin.getByLabel("Peças boas")).toHaveValue("");   // não chuta: quem finaliza diz quantas ficaram boas
  await fin.getByLabel("Peças boas").fill("38");
  await fin.getByLabel("Motivo").selectOption("Defeito de acabamento");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/12c-finalizar.png` });
  await fin.getByRole("button", { name: "Finalizar bandeja" }).click();
  await expect(maq).toContainText("livre");
  // a OP chegou nas 38 boas: concluída (sai da esteira; fica no histórico)
  await page.getByRole("navigation", { name: "Produção" }).getByRole("link", { name: "Histórico" }).click();
  await page.getByRole("link", { name: "OP-0001" }).first().click();
  await expect(page.locator("h1")).toContainText("Concluída");
  await expect(page.getByRole("row", { name: /38 de 42/ })).toBeVisible();

  // ajustar a bandeja sem cancelar: fica na auditoria com o antes → depois
  await page.goto("/app/producao/apontamentos");
  await page.locator("details.row-menu summary").first().click();
  await page.getByRole("button", { name: "Ajustar" }).click();
  const aj = page.locator("dialog[open]");
  await aj.getByLabel("Horas").fill("50");
  await aj.getByLabel("Motivo do ajuste").fill("a máquina marcou 50 h");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/12d-ajustar.png` });
  await aj.getByRole("button", { name: "Salvar ajuste" }).click();
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await expect(page.getByText("50 h ·")).toBeVisible();
  await page.goto("/app/auditoria?area=producao");
  await expect(page.getByText("Ajustou bandeja").first()).toBeVisible();
  await expect(page.getByText("a máquina marcou 50 h")).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/16-auditoria.png`, fullPage: true });

  await page.goto("/app/producao/apontamentos");
  await expect(page.getByRole("link", { name: "OP-0001" }).first()).toBeVisible();

  // depois da impressora: uma peça quebrou ao tirar o suporte
  await page.goto("/app/producao");
  // passo 2 · acabamento: toca na figura do quadro e a baixa abre com ela escolhida
  await page.locator("#acabamento .fig-btn").first().click();
  const pa = page.locator("dialog[open]");
  await expect(pa.getByLabel("Figura")).toHaveValue(pecaId);
  await pa.getByLabel("Quantas estragaram").fill("1");
  await pa.locator("label.choice", { hasText: "Quebrou ao tirar o suporte" }).click();
  await expect(pa.locator(".happen")).toContainText("ficam 37");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/12c2-perda-acabamento.png` });
  await pa.getByRole("button", { name: "Dar baixa" }).click();
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await expect(page.locator("#acabamento .fig-btn").first()).toContainText("37");
  // embala 3 pacotes com 3 dessas peças (passo 3 da esteira: o único lugar com Embalar)
  await page.goto("/app/producao");
  await expect(page.getByRole("button", { name: "Embalar pacotes" })).toHaveCount(1);
  await page.locator("#embalar").getByRole("button", { name: "Embalar pacotes" }).click();
  const emb = page.locator("dialog[open]");
  await emb.getByLabel("Quantos pacotes").fill("3");
  await emb.getByLabel("Unidade").selectOption({ label: "Unidade principal" });
  await emb.locator("input[name=pickQty]").first().fill("3");   // a única figura em estoque é a que acabou de sair
  await emb.getByRole("button", { name: "Lançar embalagem" }).click();
  await expect(page.locator(".toast-tx").last()).toBeVisible();
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  // passo 3 · montar caixas de 15: 2 caixas (nº 1 e 2), folha para imprimir, desfazer a última
  await expect(page.locator(".box-rule")).toContainText("próxima caixa: nº 1");
  await page.locator("#embalar").getByRole("button", { name: "Montar caixas" }).click();
  const mc = page.locator("dialog[open]");
  await mc.getByLabel("Quantas caixas").fill("2");
  await expect(mc.locator(".happen")).toContainText("2 Padrão");
  await expect(mc.locator(".box-totals")).toContainText("Pedro");
  await mc.getByRole("button", { name: "Montar 2 caixas" }).click();
  await expect(page.getByRole("heading", { name: "Caixas nº 1 a 2" })).toBeVisible();
  await expect(page.locator(".box-card")).toHaveCount(2);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/13a-caixas.png`, fullPage: true });
  await page.getByRole("button", { name: "Desfazer esta montagem" }).click();
  await expect(page.locator(".box-rule")).toContainText("próxima caixa: nº 1");

  // passo 3 · perda na embalagem: um sachê queimou na seladora
  await page.locator("#embalar").getByRole("button", { name: "Perda na embalagem" }).click();
  const pe = page.locator("dialog[open]");
  await pe.getByLabel("O que estragou").selectOption((await pe.locator("option", { hasText: "Sachê" }).getAttribute("value"))!);
  await pe.locator("label.choice", { hasText: "Queimou na seladora" }).click();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/13b-perda-embalagem.png` });
  await pe.getByRole("button", { name: "Dar baixa" }).click();
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/13-producao.png`, fullPage: true });

  // dashboard da produção
  await page.goto("/app/producao/painel");
  await expect(page.getByRole("region", { name: "Resumo" }).locator(".tile").first()).toContainText("38");
  await expect(page.getByText("Defeito de acabamento").first()).toBeVisible();
  // caixinha de período: ontem não teve bandeja; hoje teve
  await page.locator(".period-pick summary").click();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/15b-periodo.png` });
  await page.getByRole("menuitem", { name: "Ontem" }).click();
  await expect(page.getByText("Nenhuma bandeja finalizada neste período")).toBeVisible();
  await page.locator(".period-pick summary").click();
  await page.getByRole("menuitem", { name: "Hoje" }).click();
  await expect(page.getByRole("region", { name: "Resumo" }).locator(".tile").first()).toContainText("38");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/15-dashboard-producao.png`, fullPage: true });

  await page.locator(".side").getByRole("link", { name: "Painel" }).click();
  const prod = page.locator("section.card", { has: page.getByRole("heading", { name: "Produção", exact: true }) });
  await expect(prod.locator(".tile").nth(0)).toContainText("38");
  await expect(prod.locator(".tile").nth(1)).toContainText("9,5%");
  await expect(page.getByRole("heading", { name: "Margem por produto" })).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/14-painel-completo.png`, fullPage: true });
});
