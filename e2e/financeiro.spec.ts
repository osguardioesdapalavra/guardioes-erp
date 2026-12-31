/** Cliente → pedido consignado (remessa, acerto) → a receber no financeiro → baixa. */
import { expect, test } from "@playwright/test";

const SHOTS = process.env.E2E_SHOTS;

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
  await mov.locator("label.choice", { hasText: "Entrada" }).click();
  await mov.getByLabel("Quantidade").fill("30");
  await mov.getByLabel("Motivo").fill("Caixa para consignado");
  await mov.getByRole("button", { name: "Registrar" }).click();
  await expect(page.locator(".toast-tx").last()).toBeVisible();

  await page.keyboard.press("Escape");
  // cliente novo (ponto de consignado) e as telas do novo pedido nas modalidades
  // Comercial: vendedor e meta do mês (o Painel passa a mostrar a meta em pacotes)
  await page.locator(".side").getByRole("link", { name: "Comercial" }).click();
  await page.getByRole("navigation", { name: "Comercial" }).getByRole("link", { name: "Vendedores" }).click();
  await page.getByRole("button", { name: "Novo vendedor" }).click();
  let cdlg = page.locator("dialog[open]");
  await cdlg.getByLabel("Nome").fill("Rafael Externo");
  await cdlg.getByLabel("Tipo").selectOption("externo");
  await cdlg.getByLabel("Comissão (%)").fill("5");
  await cdlg.getByLabel("Região / rota").fill("Litoral SC");
  await cdlg.getByRole("button", { name: "Cadastrar vendedor" }).click();
  await expect(page.getByRole("row", { name: /Rafael Externo/ })).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/40-vendedores.png`, fullPage: true });
  await page.getByRole("navigation", { name: "Comercial" }).getByRole("link", { name: "Metas" }).click();
  await page.getByRole("button", { name: "Nova meta" }).click();
  cdlg = page.locator("dialog[open]");
  await cdlg.getByLabel("Meta por mês").fill("600");
  await cdlg.getByRole("button", { name: "Criar meta" }).click();
  await page.getByRole("button", { name: "Nova meta" }).click();
  cdlg = page.locator("dialog[open]");
  await cdlg.getByLabel("O que medir").selectOption("faturamento");
  await cdlg.getByLabel("De quem").selectOption("vendedor");
  await cdlg.getByLabel("Vendedor").selectOption({ label: "Rafael Externo" });
  await cdlg.getByLabel("Meta por mês (R$)").fill("5.000,00");
  await cdlg.getByRole("button", { name: "Criar meta" }).click();
  await expect(page.getByRole("row", { name: /Rafael Externo/ })).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/41-metas.png`, fullPage: true });

  await page.getByRole("navigation", { name: "Comercial" }).getByRole("link", { name: "Clientes" }).click();
  await page.getByRole("link", { name: "Novo cliente" }).click();
  await page.getByRole("radio", { name: "Jurídica (CNPJ)" }).check();
  await page.getByLabel("Razão social").fill("Livraria Shalom");
  await page.getByLabel("Segmento").fill("Livraria");
  await page.getByLabel("Compra normalmente").selectOption("consignacao");
  await page.getByLabel("Paga quantos dias depois do acerto").fill("15");
  await page.getByLabel("Vendedor responsável").selectOption({ label: "Rafael Externo" });
  await page.getByRole("button", { name: "Cadastrar cliente" }).click();
  await expect(page.getByRole("heading", { name: "Livraria Shalom" })).toBeVisible();

  // pedido com cliente novo: "+ Novo cliente" no fim da lista leva o que foi digitado para o Nome
  await page.goto("/app/pedidos/novo");
  await page.getByRole("combobox", { name: "Buscar cliente" }).fill("Papelaria Nova");
  await page.getByRole("option", { name: /Novo cliente: “Papelaria Nova”/ }).click();
  await expect(page.locator("input[name=customerName]")).toHaveValue("Papelaria Nova");
  await expect(page.locator("input[name=customerDoc]")).toBeFocused();
  // consignação esquecida: dá para lançar com a data em que os pacotes ficaram na loja
  await page.locator(".modality-card").filter({ has: page.locator("b", { hasText: /^Consignação$/ }) }).click();
  await expect(page.getByLabel("Data da entrega")).toBeVisible();

  if (SHOTS) {
    await page.goto("/app/pedidos/novo");
    for (const [i, m] of (["Venda", "Faturada", "Consignação", "Cortesia"] as const).entries()) {
      await page.locator(".modality-card").filter({ has: page.locator("b", { hasText: new RegExp(`^${m}$`) }) }).click();
      if (m !== "Venda") {
        await page.getByRole("combobox", { name: "Buscar cliente" }).fill("Shalom");
        await page.getByRole("listbox").getByRole("option").first().click();
      }
      await page.getByLabel("Item 1").selectOption({ label: "KIT-1 · 1 Blind Box" });
      await page.getByLabel("Quantidade 1").fill(m === "Cortesia" ? "2" : "30");
      await page.screenshot({ path: `${SHOTS}/3${i}-novo-pedido-${m.toLowerCase()}.png`, fullPage: true });
    }
    await page.goto("/app/configuracoes/precos");
    await page.screenshot({ path: `${SHOTS}/34-tabelas-de-preco.png`, fullPage: true });
    await page.goto("/app/clientes");
  }

  // faturada (atacado): rascunho → confirmar → faturar
  await page.goto("/app/pedidos/novo");
  await page.locator(".modality-card").filter({ has: page.locator("b", { hasText: /^Faturada$/ }) }).click();
  await page.getByRole("combobox", { name: "Buscar cliente" }).fill("Shalom");
  await page.getByRole("listbox").getByRole("option").first().click();
  await page.getByLabel("Item 1").selectOption({ label: "KIT-1 · 1 Blind Box" });
  await page.getByLabel("Quantidade 1").fill("30");
  await expect(page.getByLabel("Prazo em dias")).toHaveValue("15");
  // o calendário ao lado mostra o vencimento; escolher a data ajusta os dias
  const venc = page.getByLabel("Vencimento", { exact: true });
  const hoje = new Date(); const em = (n: number) => { const d = new Date(hoje); d.setDate(d.getDate() + n); return d.toLocaleDateString("en-CA"); };
  await expect(venc).toHaveValue(em(15));
  await venc.fill(em(20));
  await expect(page.getByLabel("Prazo em dias")).toHaveValue("20");
  await page.getByLabel("Prazo em dias").fill("15");
  await expect(venc).toHaveValue(em(15));
  await page.getByRole("button", { name: "+ Bonificação" }).click();
  await expect(page.getByLabel("Bonificação 2")).toBeChecked();
  await expect(page.getByText("30 pacotinho(s) + 1 em bonificação")).toBeVisible();
  await page.getByRole("button", { name: "Salvar rascunho" }).click();
  await expect(page.getByRole("heading", { name: /Pedido P0000\d/ })).toContainText("Rascunho");
  await page.getByRole("button", { name: "Confirmar pedido" }).click();
  await expect(page.getByRole("heading", { name: /Pedido P0000\d/ })).toContainText("Confirmado");
  await expect(page.locator("h1 .not-shipped").first()).toHaveText("não faturado");
  const fat = page.locator("section.card", { has: page.getByRole("heading", { name: "Faturar" }) });
  await fat.getByLabel("Número da nota fiscal").fill("321");
  await fat.getByRole("button", { name: "Faturar" }).click();
  await expect(page.getByRole("heading", { name: "Faturado", exact: true })).toBeVisible();
  await expect(page.getByText("nota de remessa em bonificação")).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/39-pedido-faturado.png`, fullPage: true });

  await page.goto("/app/clientes");
  await page.getByRole("link", { name: "Livraria Shalom" }).click();
  await page.getByRole("link", { name: "Consignar" }).click();
  await expect(page.locator(".modality-card.on")).toContainText("Consignação");
  await page.getByLabel("Item 1").selectOption({ label: "KIT-1 · 1 Blind Box" });
  await page.getByLabel("Quantidade 1").fill("30");
  await expect(page.getByLabel("Preço por pacotinho (R$)")).toHaveValue("25,90");   // tabela Revenda desde 08/12
  await page.getByLabel("Sai de qual unidade").selectOption({ label: "Unidade principal" });
  await page.getByRole("button", { name: "Criar consignação e registrar remessa" }).click();
  await expect(page.getByRole("heading", { name: /Consignado P0000\d/ })).toContainText("Em consignação");

  await page.getByRole("button", { name: "Acertar" }).click();
  const acerto = page.locator("dialog[open]");
  await acerto.getByLabel("Sobrou de PACOTE-ORIGEM").fill("10");
  await acerto.getByLabel("Recolhido volta para / reposição sai de").selectOption({ label: "Unidade principal" });
  await acerto.getByRole("button", { name: "Registrar acerto" }).click();
  await expect(page.locator(".toast-tx").last()).toContainText("20 vendido(s), R$ 518,00 a receber");
  if (SHOTS) { await page.reload(); await page.screenshot({ path: `${SHOTS}/35-consignado-no-pedido.png`, fullPage: true }); }

  // Consignados: a loja aparece com o que ficou lá e o acerto a receber; anotar uma visita
  const consigUrl = page.url();
  await page.goto("/app/consignados");
  const linha = page.locator("tr", { hasText: "Livraria Shalom" });
  await expect(linha).toContainText("pacotes");
  await expect(linha).toContainText("R$ 518,00");
  await linha.getByRole("button", { name: "Anotar contato" }).click();
  const ct = page.locator("dialog[open]");
  await ct.locator("label.choice", { hasText: "Visita" }).click();
  await ct.getByLabel("O que ficou combinado").fill("Vendeu bem, pediu reposição de 20.");
  await ct.getByRole("button", { name: "15 dias" }).click();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/35b-consignados-contato.png` });
  await ct.getByRole("button", { name: "Anotar" }).click();
  await expect(page.locator(".toast-tx").last()).toContainText("Visita anotada");
  await expect(linha).toContainText("Visita hoje");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/35c-consignados.png`, fullPage: true });
  await page.goto(consigUrl);

  // documentos: termo de consignação → link do cliente → aceite
  const orderUrl = page.url();
  const docs = page.locator("section.card", { has: page.getByRole("heading", { name: "Documentos para o cliente" }) });
  await docs.locator(".doc-item", { hasText: "Termo de consignação" }).getByRole("button", { name: /Gerar/ }).click();
  const gen = page.locator("dialog[open]");
  await gen.getByLabel("Enviar para o e-mail").fill("compras@shalom.com");
  await gen.getByRole("button", { name: /Gerar/ }).click();
  await expect(gen.getByRole("link", { name: "WhatsApp" })).toBeVisible();
  await gen.getByRole("button", { name: "Fechar" }).click();
  await page.reload();
  const termo = docs.locator(".doc-item", { hasText: "Termo de consignação" });
  await termo.getByRole("link", { name: "Ver / imprimir" }).click();
  await expect(page.locator(".doc-title")).toContainText("Termo de consignação");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/37-termo-consignacao.png`, fullPage: true });
  await page.goto(orderUrl);
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await termo.getByRole("button", { name: "Copiar link" }).click();
  const pub = await page.evaluate(() => navigator.clipboard.readText());
  expect(pub).toMatch(/\/d\/[A-Za-z0-9_-]{32}$/);
  await page.goto(pub);
  await expect(page.getByRole("heading", { name: "Confirmar" })).toBeVisible();
  await page.getByLabel("Seu nome completo").fill("Ana da Livraria");
  await page.getByLabel(/Li o termo/).check();
  await page.getByRole("button", { name: "Estou de acordo" }).click();
  await expect(page.locator(".doc-accepted")).toContainText("Ana da Livraria");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/38-termo-aceito-cliente.png`, fullPage: true });
  await page.goto(orderUrl);
  await expect(termo.locator(".badge")).toContainText("Aceito por Ana da Livraria");

  await page.goto("/app/pedidos?aba=atacado");
  await expect(page.getByRole("row", { name: /Livraria Shalom/ }).first()).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/36-pedidos-atacado.png`, fullPage: true });
  await page.goto("/app/comercial");
  await expect(page.getByRole("row", { name: /Rafael Externo/ })).toContainText("R$");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/42-comercial.png`, fullPage: true });
  await page.goto("/app");
  await expect(page.getByText(/Pacotes vendidos · meta de/)).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/43-painel-meta.png`, fullPage: true });
  await page.goto("/app");

  await page.locator(".side").getByRole("link", { name: "Financeiro" }).click();
  await expect(page.getByRole("heading", { name: "Caixa projetado" })).toBeVisible();
  await expect(page.locator("table.weekcash").first()).toBeVisible();
  await expect(page.locator("svg.chart.mbal").first()).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/44-visao-financeira.png`, fullPage: true });

  // resultado: vendido × recebido × a receber, e margem por pacote
  await page.goto("/app/financeiro/resultado");
  const glance = page.locator("section.glance");
  await expect(glance).toContainText("Vendido");
  await expect(glance).toContainText("Recebido no mês");
  await expect(glance).toContainText("A receber das vendas do mês");
  await expect(page.getByText(/por pacote/).first()).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/44b-resultado.png`, fullPage: true });
  // o cartão "Despesas fixas" abre a lista, uma a uma
  await page.getByRole("button", { name: /Despesas fixas/ }).click();
  await expect(page.locator("dialog[open]")).toContainText(/Total das despesas fixas|Nenhuma despesa fixa/);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/44b2-despesas-fixas.png`, fullPage: false });
  await page.keyboard.press("Escape");
  // contas a receber / a pagar por período
  await page.getByRole("navigation", { name: "Financeiro" }).getByRole("link", { name: "A receber", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Contas a receber" })).toBeVisible();
  await page.getByRole("link", { name: "Próximo mês" }).click();
  await page.getByRole("link", { name: "Próximos 30 dias" }).click();
  await expect(page.locator(".fin-kpis")).toContainText("Saldo previsto");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/44g-contas-receber.png`, fullPage: true });
  await page.getByRole("navigation", { name: "Financeiro" }).getByRole("link", { name: "A pagar", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Contas a pagar" })).toBeVisible();
  const dl = page.waitForEvent("download");
  await page.getByRole("link", { name: /Baixar planilha/ }).click();
  expect((await dl).suggestedFilename()).toMatch(/^contas-a-pagar-.*\.csv$/);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/44h-contas-pagar.png`, fullPage: true });
  await page.getByRole("navigation", { name: "Financeiro" }).getByRole("link", { name: "Mercado Livre" }).click();
  await expect(page.getByText("Calendário do que vai ser liberado")).toBeVisible();
  await expect(page.locator(".fin-kpis")).toContainText("A liberar");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/44c-mercado-livre.png`, fullPage: true });
  await page.getByRole("navigation", { name: "Financeiro" }).getByRole("link", { name: "Asaas" }).click();
  await expect(page.getByRole("heading", { name: /Ligar o Asaas com segurança/ })).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/44d-asaas.png`, fullPage: true });
  await page.goto("/app/pedidos/notas");
  await expect(page.getByRole("heading", { name: "Importar notas do Base" })).toBeVisible();
  await expect(page.getByRole("heading", { name: /Pedidos sem nota/ })).toBeVisible();
  // uma nota de teste sem pedido: aparece para ligar à mão, com o buscador largo
  const key = "42261270558572000176550010000000991904766737";
  const xml = `<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe"><NFe><infNFe Id="NFe${key}"><ide><nNF>99</nNF><serie>1</serie><dhEmi>2026-12-18T10:00:00-03:00</dhEmi><tpNF>1</tpNF></ide>`
    + `<emit><CNPJ>12ABC34501DE35</CNPJ></emit><dest><CPF>52998224725</CPF><xNome>TESTE NOTA</xNome></dest><total><ICMSTot><vNF>39.90</vNF></ICMSTot></total></infNFe></NFe>`
    + `<protNFe><infProt><chNFe>${key}</chNFe><cStat>100</cStat></infProt></protNFe></nfeProc>`;
  await page.locator("#notes-files").setInputFiles({ name: "99.xml", mimeType: "text/xml", buffer: Buffer.from(xml) });
  await page.getByRole("button", { name: "Importar notas" }).click();
  await expect(page.getByText(/1 nota\(s\) lida\(s\)/)).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: /Notas sem pedido \(1\)/ })).toBeVisible();
  await page.getByLabel("Pedido da NF 99").click();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/44f-nota-ligar.png`, fullPage: false });
  await page.keyboard.press("Escape");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/44e-notas.png`, fullPage: true });
  await page.goto("/app/financeiro/resultado");
  await page.getByRole("navigation", { name: "Financeiro" }).getByRole("link", { name: "Lançamentos" }).click();
  await page.getByLabel("Buscar", { exact: true }).fill("Shalom");
  await page.getByRole("button", { name: "Filtrar" }).click();
  await expect(page.getByRole("row", { name: /Livraria Shalom/ })).toHaveCount(2);   // acerto do consignado + pedido faturado
  const row = page.getByRole("row", { name: /Livraria Shalom/ }).filter({ hasText: "R$ 518,00" });
  await expect(row).toContainText("A vencer");
  await row.getByRole("checkbox").check();
  const bar = page.locator(".bulk-bar");
  await expect(bar).toContainText("1 marcado(s)");
  await bar.locator("select[name=accountId]").selectOption({ label: "Banco" });
  await bar.getByRole("button", { name: "Dar baixa nos marcados" }).click();
  await expect(page.getByRole("row", { name: /Livraria Shalom/ }).filter({ hasText: "R$ 518,00" })).toContainText("Recebido");
  await expect(bar).toHaveCount(0);

  // despesa nova pela janela, já paga, e saque do Mercado Pago para o banco
  await page.getByRole("button", { name: "+ Despesa", exact: true }).click();
  const dlg = page.locator("dialog[open]");
  await dlg.getByLabel("Descrição").fill("Energia elétrica");
  await dlg.getByLabel("Categoria").selectOption("Outras despesas");
  await dlg.getByLabel("Valor", { exact: true }).fill("180,00");
  await dlg.getByLabel("Foi paga").check();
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
