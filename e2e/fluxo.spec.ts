/**
 * Fluxo completo da fundação, num navegador real:
 * cadastro → painel → empresa (com erro de validação) → unidade → convite → aceite →
 * permissões do convidado → API (idempotência, CSRF, 403) → isolamento entre organizações → auditoria.
 */
import { expect, test, type Page } from "@playwright/test";
import { readFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";

const MAIL_FILE = process.env.MAIL_FILE ?? "/tmp/erp-e2e-mail.jsonl";
const SENHA = "Guardioes#2026";
const SHOTS = process.env.E2E_SHOTS;

function lastLink(to: string): string {
  if (!existsSync(MAIL_FILE)) throw new Error("nenhum e-mail gravado");
  const mails = readFileSync(MAIL_FILE, "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((m) => m.to === to);
  const m = /https?:\/\/\S+/.exec(mails.at(-1).text);
  return m![0];
}

async function shot(page: Page, name: string) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

test("fluxo da fundação de ponta a ponta", async ({ browser, page, baseURL }) => {
  // 1) cadastro da conta + organização + empresa
  await page.goto("/");
  await expect(page).toHaveURL(/\/entrar$/);
  await shot(page, "01-entrar");
  await page.getByRole("link", { name: "Criar conta da empresa" }).click();
  await page.getByLabel("Seu nome").fill("Daniel Tavares");
  await page.getByLabel("E-mail").fill("daniel@e2e.test");
  await page.getByRole("textbox", { name: "Senha", exact: true }).fill(SENHA);
  await page.getByLabel("Repita a senha").fill(SENHA);
  await page.getByLabel("Nome da organização").fill("Guardiões da Palavra");
  await page.getByLabel("Primeira empresa: razão social").fill("Daniel Tavares Ltda");
  await page.getByLabel("CNPJ").fill("12.ABC.345/01DE-35");
  await page.getByLabel("UF").selectOption("SC");
  await page.getByLabel("Cidade").fill("Itajaí");
  await page.getByRole("button", { name: "Criar conta e organização" }).click();

  await expect(page).toHaveURL(/\/app$/);
  await expect(page.getByRole("heading", { name: "Olá, Daniel." })).toBeVisible();
  await expect(page.locator(".role-chip")).toHaveText("Administrador");
  // painel sem vendas ainda: sem pendências e sem números inventados
  await expect(page.getByRole("heading", { name: "Curva do mês" })).toBeVisible();
  await expect(page.getByText("Nada pendente")).toBeVisible();
  await shot(page, "02-painel");

  // 2) nova empresa: CNPJ inválido é recusado com mensagem no campo; depois cadastra
  // cadastros ficam na engrenagem de Configurações, fora da barra do dia a dia
  await expect(page.locator(".side").getByRole("link", { name: "Empresas e unidades" })).toHaveCount(0);
  await page.getByRole("link", { name: "Configurações" }).click();
  await page.getByRole("link", { name: /Empresas e unidades/ }).click();
  await page.getByRole("link", { name: "Nova empresa" }).click();
  await page.getByLabel("Razão social").fill("Tutty & Jope Comércio");
  await page.getByLabel("CNPJ").fill("11.222.333/0001-00");
  await page.getByRole("button", { name: "Cadastrar empresa" }).click();
  await expect(page.locator(".alert.error")).toContainText("CNPJ inválido");
  await page.getByLabel("CNPJ").fill("11.222.333/0001-81");
  await page.getByRole("button", { name: "Cadastrar empresa" }).click();
  await expect(page.getByRole("heading", { name: "Tutty & Jope Comércio" })).toBeVisible();
  await expect(page.getByText("11.222.333/0001-81")).toBeVisible();

  // 3) unidade
  await page.getByText("Adicionar unidade").click();
  await page.getByLabel("Nome").first().fill("Ateliê Itajaí");
  await page.getByRole("button", { name: "Adicionar" }).click();
  await expect(page.getByRole("cell", { name: "Ateliê Itajaí" })).toBeVisible();
  await shot(page, "03-empresa");

  // 4) convite para operador de produção
  await page.getByRole("link", { name: "Configurações" }).click();
  await page.getByRole("link", { name: /Equipe e papéis/ }).click();
  await page.getByLabel("E-mail").fill("operador@e2e.test");
  await page.getByLabel("Papel").selectOption({ label: "Operador de produção" });
  await page.getByRole("button", { name: "Enviar convite" }).click();
  await expect(page.locator(".alert.ok")).toContainText("Convite");
  await expect(page.getByText("operador@e2e.test")).toBeVisible();
  await shot(page, "04-equipe");

  // 5) o operador aceita em outro navegador e entra com o papel certo
  const link = lastLink("operador@e2e.test");
  expect(link.startsWith(`${baseURL}/convite?token=`)).toBe(true);
  const opCtx = await browser.newContext();
  const op = await opCtx.newPage();
  await op.goto(link);
  await expect(op.getByRole("heading", { name: "Entrar em Guardiões da Palavra" })).toBeVisible();
  await op.getByLabel("Seu nome").fill("Ana Operadora");
  await op.getByLabel("Crie uma senha").fill(SENHA);
  await op.getByRole("button", { name: "Aceitar convite" }).click();
  await expect(op).toHaveURL(/\/app$/);
  await expect(op.locator(".role-chip")).toHaveText("Operador de produção");
  await op.getByRole("link", { name: "Configurações" }).click();
  await expect(op.getByRole("heading", { name: "Configurações" })).toBeVisible();
  await expect(op.getByRole("link", { name: /Equipe e papéis/ })).toHaveCount(0);
  await op.goto("/app/empresas/nova");
  await expect(op.getByText("Seu papel não dá acesso a esta área")).toBeVisible();
  // o convite não serve duas vezes
  await op.goto(link);
  await expect(op.getByRole("heading", { name: "Convite indisponível" })).toBeVisible();

  // 6) API: operador não cria empresa; sem Origin é bloqueado; dono cria com idempotência
  const origin = new URL(baseURL!).origin;
  const opPost = await op.request.post("/api/v1/companies", {
    headers: { origin, "content-type": "application/json" }, data: { legalName: "Empresa do operador" },
  });
  expect(opPost.status()).toBe(403);

  const semOrigin = await page.request.post("/api/v1/companies", {
    headers: { "content-type": "application/json" }, data: { legalName: "Sem origem Ltda" },
  });
  expect(semOrigin.status()).toBe(403);

  const req = () => page.request.post("/api/v1/companies", {
    headers: { origin, "content-type": "application/json", "idempotency-key": "e2e-chave-0001" },
    data: { legalName: "Criada pela API Ltda", uf: "PR" },
  });
  const r1 = await req(); const r2 = await req();
  expect(r1.status()).toBe(201);
  expect(r2.status()).toBe(200);
  expect(r2.headers()["idempotent-replayed"]).toBe("true");
  expect((await r1.json()).data.id).toBe((await r2.json()).data.id);
  const me = await (await page.request.get("/api/v1/me")).json();
  expect(me.data.role).toBe("admin");
  const list = await (await page.request.get("/api/v1/companies")).json();
  expect(list.data.filter((c: { legalName: string }) => c.legalName === "Criada pela API Ltda")).toHaveLength(1);
  const companyId = list.data.find((c: { legalName: string }) => c.legalName === "Tutty & Jope Comércio").id;

  // 7) outra organização não enxerga nada da primeira, nem pela URL nem pela API
  const outroCtx = await browser.newContext();
  const outro = await outroCtx.newPage();
  await outro.goto("/criar-conta");
  await outro.getByLabel("Seu nome").fill("Outra Pessoa");
  await outro.getByLabel("E-mail").fill("outra@e2e.test");
  await outro.getByRole("textbox", { name: "Senha", exact: true }).fill(SENHA);
  await outro.getByLabel("Repita a senha").fill(SENHA);
  await outro.getByLabel("Nome da organização").fill("Outra Fábrica");
  await outro.getByRole("button", { name: "Criar conta e organização" }).click();
  await expect(outro).toHaveURL(/\/app$/);
  // com o carregamento instantâneo (loading.tsx) a página já começa a responder antes: o status fica 200, o conteúdo é "Não encontrado"
  await outro.goto(`/app/empresas/${companyId}`);
  await expect(outro.getByRole("heading", { name: "Não encontrado" })).toBeVisible();
  expect((await outro.request.get(`/api/v1/companies/${companyId}`)).status()).toBe(404);
  const outrasEmpresas = await (await outro.request.get("/api/v1/companies")).json();
  expect(outrasEmpresas.data).toHaveLength(0);

  // 8) auditoria registra o que aconteceu
  await page.goto("/app/auditoria");
  for (const t of ["Criou a organização", "Cadastrou empresa", "Cadastrou unidade", "Convidou", "Aceitou convite"]) {
    await expect(page.getByText(t).first()).toBeVisible();
  }
  await shot(page, "05-auditoria");

  // 9) celular
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/app");
  await expect(page.getByRole("heading", { name: "Olá, Daniel." })).toBeVisible();
  await shot(page, "06-celular");

  await opCtx.close(); await outroCtx.close();
});

test("catálogo e estoque de ponta a ponta", async ({ page }) => {
  await page.goto("/entrar");
  await page.getByLabel("E-mail").fill("daniel@e2e.test");
  await page.getByLabel("Senha").fill(SENHA);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/app$/);

  // catálogo vazio numa organização nova (a Coleção Origem entra pela instalação, não por botão)
  // o catálogo agora mora em Cadastros › Produtos; a busca do topo também leva lá
  await page.locator(".side").getByRole("link", { name: "Cadastros" }).click();
  await expect(page.getByRole("heading", { name: "Funcionários" })).toBeVisible();
  await page.getByRole("link", { name: "Produtos", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Catálogo vazio" })).toBeVisible();
  await page.getByRole("combobox", { name: /Buscar pedido/ }).fill("novo pedido");
  await expect(page.getByRole("option", { name: "Novo pedido" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: /Coleção Origem/ })).toHaveCount(0);

  // novo filamento em gramas
  await page.getByRole("link", { name: "Novo item" }).click();
  await page.getByLabel("SKU (código interno)").fill("pla-azul-1kg");
  await page.getByLabel("Tipo").selectOption("materia_prima");
  await page.getByLabel("Unidade de estoque").selectOption("g");
  await page.getByLabel("Nome").fill("PLA Azul 1 kg");
  await page.getByLabel("Custo de referência (R$ por unidade)").fill("0,12");
  await page.getByLabel("Estoque mínimo").fill("500");
  await page.getByRole("button", { name: "Cadastrar item" }).click();
  await expect(page.getByRole("heading", { name: "PLA Azul 1 kg" })).toBeVisible();
  await expect(page.getByText("PLA-AZUL-1KG").first()).toBeVisible();

  // compra à mão em rolos: 2 rolos de 1 kg a R$ 118,90 dá o valor exato da nota e 2.000 g no estoque
  const itemUrl = page.url();
  await page.goto("/app/compras/nova");
  await page.getByLabel("Item 1", { exact: true }).selectOption({ label: "PLA-AZUL-1KG · PLA Azul 1 kg (g)" });
  await expect(page.getByLabel("Unidade da quantidade 1")).toHaveValue("1000");
  await page.getByLabel("Quantidade 1", { exact: true }).fill("2");
  await page.getByLabel("Preço 1", { exact: true }).fill("118,90");
  await expect(page.getByText("= 2.000 g no estoque")).toBeVisible();
  await expect(page.getByText("R$ 237,80").first()).toBeVisible();
  await page.goto(itemUrl);

  // entrada, saída acima do saldo (recusada sem perder o formulário) e saída válida
  await page.getByRole("link", { name: "Movimentar" }).click();
  await page.getByRole("button", { name: "Movimentar", exact: true }).click();
  const mov = page.locator("dialog[open]");
  await mov.getByLabel("Item").selectOption({ label: "PLA-AZUL-1KG · PLA Azul 1 kg (g)" });
  await mov.getByLabel("Unidade").selectOption({ label: "Unidade principal" });
  await mov.locator("label.choice", { hasText: "Entrada" }).click();
  await mov.getByLabel("Quantidade").fill("1000");
  await mov.getByLabel("Custo unitário (opcional)").fill("0,12");
  await mov.getByLabel("Motivo").fill("Compra de 1 rolo");
  await mov.getByRole("button", { name: "Registrar" }).click();
  await expect(page.locator(".toast-tx").last()).toHaveText("Movimento registrado.");
  await expect(page.locator("dialog[open]")).toHaveCount(0);   // deu certo: a janela fecha e o aviso fica

  await page.getByRole("button", { name: "Movimentar", exact: true }).click();
  await mov.getByLabel("Item").selectOption({ label: "PLA-AZUL-1KG · PLA Azul 1 kg (g)" });
  await mov.getByLabel("Unidade").selectOption({ label: "Unidade principal" });
  await mov.locator("label.choice", { hasText: "Saída" }).click();
  await mov.getByLabel("Quantidade").fill("1500");
  await mov.getByLabel("Motivo").fill("Impressão grande demais");
  await mov.getByRole("button", { name: "Registrar" }).click();
  await expect(mov.locator(".alert.error")).toContainText("no estoque: há 1.000 g");
  await expect(mov.getByLabel("Motivo")).toHaveValue("Impressão grande demais");   // nada se perdeu
  await mov.getByLabel("Quantidade").fill("620");
  await mov.getByRole("button", { name: "Registrar" }).click();
  await expect(page.locator("dialog[open]")).toHaveCount(0);   // fechou: o segundo movimento foi gravado
  await expect(page.locator(".toast-tx").last()).toHaveText("Movimento registrado.");

  await page.reload();
  const row = page.getByRole("row", { name: /PLA-AZUL-1KG/ }).first();
  await expect(row).toContainText("380 g");
  await expect(row).toContainText("baixo");
  await shot(page, "08-estoque");
});

test("pedidos de ponta a ponta: lote, pré-venda, pagamento, separação e envio", async ({ page }) => {
  // instalação da Coleção Origem pelo script (o mesmo usado na publicação)
  const out = execFileSync("npx", ["tsx", "scripts/instalar-colecao-origem.ts", "--email", "daniel@e2e.test", "--org", "guardioes-da-palavra"], { encoding: "utf8" });
  expect(out).toContain("24 itens criados");

  await page.goto("/entrar");
  await page.getByLabel("E-mail").fill("daniel@e2e.test");
  await page.getByLabel("Senha").fill(SENHA);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/app$/);

  // lote com capacidade 2
  await page.getByLabel("Principal").getByRole("link", { name: "Pedidos", exact: true }).click();
  await page.getByRole("link", { name: "Lotes", exact: true }).click();
  const novo = page.locator("section", { has: page.getByRole("heading", { name: "Novo lote" }) });
  await novo.getByLabel("Nome").fill("Lote Fundador");
  await novo.getByLabel("Capacidade (pedidos pagos)").fill("2");
  await novo.getByRole("button", { name: "Criar lote" }).click();
  await expect(page.locator(".toast-tx").last()).toHaveText("Lote criado.");

  // pedido de pré-venda: Kit 3 + frete, com erro de validação sem perder o que foi digitado
  await page.goto("/app/pedidos/novo");
  await page.getByLabel("Item 1").selectOption({ label: "KIT-3 · 3 Blind Boxes · Combo Explorador" });
  await page.getByLabel("Frete (R$)").fill("20,30");
  await expect(page.locator(".stat .value")).toContainText("140,00");
  await page.getByRole("button", { name: "Criar pedido" }).click();
  await expect(page.locator(".err").first()).toContainText("nome do cliente");
  await expect(page.getByLabel("Frete (R$)")).toHaveValue("20,30");
  await page.getByRole("textbox", { name: "Nome", exact: true }).fill("Maria Cliente");
  await page.getByLabel("E-mail").fill("maria@exemplo.com");
  await page.getByRole("button", { name: "Criar pedido" }).click();
  await expect(page.getByRole("heading", { name: /Pedido P00001/ })).toBeVisible();
  await expect(page.getByText("Aguardando pagamento").first()).toBeVisible();
  await expect(page.getByText("Pré-venda não reserva estoque até a separação.")).toBeVisible();

  // pagamento idempotente
  const pay = page.locator("section", { has: page.getByRole("heading", { name: "Registrar pagamento" }) });
  await pay.getByLabel("Referência / comprovante").fill("MP-777");
  await pay.getByRole("button", { name: "Confirmar pagamento" }).click();
  await expect(page.getByRole("heading", { name: /Pedido P00001/ })).toContainText("Pago");

  // demanda de produção aparece na lista
  await page.goto("/app/pedidos");
  await expect(page.getByRole("link", { name: /Falta produzir/ })).toBeVisible();
  await expect(page.getByText("1 de 2 pagos")).toHaveCount(0);   // a faixa dos lotes saiu da lista (lotes ficam em Pedidos › Lotes)
  await page.getByRole("link", { name: /Falta produzir/ }).click();
  await expect(page.locator("#embalar")).toContainText("precisam de mais 3 pacote(s)");   // esteira: passo 3 diz quantos pacotes faltam
  await page.goto("/app/pedidos");

  // separar sem pacotes falha com mensagem clara; entrada de pacotes e caixa; separa; envia
  await page.getByRole("link", { name: "P00001" }).click();
  const sep = page.locator("section", { has: page.getByRole("heading", { name: "Separar para envio" }) });
  await sep.getByRole("button", { name: "Separar para envio" }).click();
  await expect(sep.locator(".alert.error")).toContainText("Falta estoque nesta unidade: PACOTE-ORIGEM (precisa 3 un, livre 0 un).");   // embalagem de envio não bloqueia
  for (const [label, qty] of [["PACOTE-ORIGEM · Pacote surpresa · Coleção Origem (un)", "5"], ["ENVELOPE-ENVIO · Envelope de envio (un)", "2"]]) {
    await page.goto("/app/estoque");
    await page.getByRole("button", { name: "Movimentar", exact: true }).click();
    const mov = page.locator("dialog[open]");
    await mov.getByLabel("Item").selectOption({ label });
    await mov.locator("label.choice", { hasText: "Entrada" }).click();
    await mov.getByLabel("Quantidade").fill(qty);
    await mov.getByLabel("Motivo").fill("Embalagem do lote");
    await mov.getByRole("button", { name: "Registrar" }).click();
    await expect(page.locator(".toast-tx").last()).toHaveText("Movimento registrado.");
  }
  await page.goto("/app/pedidos?status=pago");
  await page.getByRole("link", { name: "P00001" }).click();
  await page.locator("section", { has: page.getByRole("heading", { name: "Separar para envio" }) }).getByRole("button", { name: "Separar para envio" }).click();
  await expect(page.getByRole("heading", { name: /Pedido P00001/ })).toContainText("Separado para envio");
  // Envios: etiqueta (sem Melhor Envio conectado a janela abre com o destinatário e a embalagem sugerida)
  await page.goto("/app/envios");
  await expect(page.getByRole("link", { name: /Gerar etiquetas em lote/ })).toBeVisible();
  await shot(page, "08b-envios");
  await page.getByRole("button", { name: "Gerar etiqueta" }).first().click();
  const lbl = page.locator("dialog[open]");
  await expect(lbl.getByLabel("Embalagem")).toBeVisible();
  await expect(lbl.getByLabel("Nome", { exact: true })).not.toHaveValue("");
  await shot(page, "08c-etiqueta");
  await page.keyboard.press("Escape");
  await page.goto("/app/envios/etiquetas");
  await expect(page.getByRole("heading", { name: "Etiquetas em lote" })).toBeVisible();
  await shot(page, "08d-etiquetas-lote");
  await page.goto("/app/expedicao");
  await expect(page.getByRole("region", { name: "Etiquetas" })).toBeVisible();
  await shot(page, "08e-expedicao");
  await page.goto("/app/pedidos?status=pronto");
  await page.getByRole("link", { name: "P00001" }).click();
  const env = page.locator("section", { has: page.getByRole("heading", { name: "Marcar como enviado" }) });
  await env.getByLabel("Código de rastreio").fill("BR123456789BR");
  await env.getByRole("button", { name: "Marcar como enviado" }).click();
  await expect(page.getByRole("heading", { name: /Pedido P00001/ })).toContainText("Enviado");
  await expect(page.getByText("BR123456789BR").first()).toBeVisible();
  await shot(page, "09-pedido");

  // estoque baixou: 5 − 3 pacotes, 2 − 1 envelope (um por pedido)
  await page.goto("/app/estoque");
  await expect(page.getByRole("row", { name: /PACOTE-ORIGEM/ }).first()).toContainText("2 un");
  await expect(page.getByRole("row", { name: /ENVELOPE-ENVIO/ }).first()).toContainText("1 un");
});
