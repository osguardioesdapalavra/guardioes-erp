/** Embaixadores da Palavra: importa do site (falso), Arca, mensagens, fecha o mês, paga o repasse com NF anexada. */
import { expect, test } from "@playwright/test";

test("comissão do Embaixador vira repasse no dia 10 e é paga com NF; Arca e mensagens", async ({ page }) => {
  await page.goto("/entrar");
  await page.getByLabel("E-mail").fill("daniel@e2e.test");
  await page.getByLabel("Senha").fill("Guardioes#2026");
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/app$/);

  await page.locator(".side").getByRole("link", { name: "Embaixadores" }).click();
  await page.getByRole("button", { name: "Importar do site" }).click();
  await expect(page.locator(".toast-tx").last()).toContainText("Importado do site");
  const row = page.getByRole("row", { name: /Ana Ferreira/ });
  await expect(row).toContainText("ANA10");
  await expect(row).toContainText("Nº 03 · Ana Ferreira");
  await expect(row).toContainText("Embaixadora da Palavra");
  await expect(row).toContainText("9");   // 3 kits de 3
  await expect(page.getByText("Somos embaixadores de Cristo.").first()).toBeVisible();

  // convocar direto no ERP: vai para o site e volta com número, cupom e link do painel
  await page.getByRole("button", { name: "👑 Convocar Embaixador" }).click();
  const conv = page.locator("dialog[open]");
  await expect(conv).toContainText("Embaixador da Palavra nº 04");
  await conv.getByLabel("Nome").fill("João Pedro");
  await conv.getByLabel("Instagram").fill("@joaopedro");
  await conv.getByLabel("WhatsApp").fill("(47) 97777-6666");
  if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/22-convocar.png` });
  await conv.getByRole("button", { name: "Convocar" }).click();
  await expect(page.locator(".toast-tx").last()).toContainText("Convocação feita: nº 04, cupom JOAOPEDRO10");
  await expect(page.getByRole("row", { name: /Nº 04 · João Pedro/ })).toContainText("Embaixador da Palavra");
  if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/20-embaixadores-lista.png`, fullPage: true });

  // o fechamento roda sozinho ao abrir a tela; refazer (na aba Repasses) não duplica
  await expect(page.getByRole("button", { name: "Fechar mês" })).toHaveCount(0);
  await page.getByRole("navigation", { name: "Embaixadores" }).getByRole("link", { name: /Repasses/ }).click();
  await page.getByRole("button", { name: "Refazer fechamento" }).click();
  const dlg = page.locator("dialog[open]");
  await dlg.getByLabel("Mês").selectOption("2026-10");
  await dlg.getByRole("button", { name: "Fechar o mês" }).click();
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  const rep = page.getByRole("row", { name: /Ana Ferreira/ });
  // 3 × 9,87 (comissão) + 100 (Reel) = 129,61
  await expect(rep).toContainText("129,61");
  await rep.getByRole("button", { name: "Pagar" }).click();
  const pay = page.locator("dialog[open]");
  await pay.getByLabel("Número da NF ou RPA").fill("2026/77");
  await pay.getByLabel(/^NF ou RPA/).setInputFiles({ name: "nf.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n% nota\n") });
  await pay.getByRole("button", { name: "Confirmar pagamento" }).click();
  // a janela fecha sozinha e o repasse sai da lista "A pagar"
  await expect(page.getByRole("row", { name: /Ana Ferreira/ })).toHaveCount(0);

  await page.goto("/app/influenciadores/repasses?s=pago");
  const paid = page.getByRole("row", { name: /Ana Ferreira/ });
  await expect(paid.getByRole("link", { name: "NF", exact: true })).toBeVisible();
  const href = await paid.getByRole("link", { name: "NF", exact: true }).getAttribute("href");
  const r = await page.request.get(href!);
  expect(r.headers()["content-type"]).toBe("application/pdf");

  await paid.getByRole("link", { name: "Nº 03 · Ana Ferreira" }).click();
  await expect(page.getByRole("row", { name: /#\d+/ }).filter({ hasText: "Paga" }).first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Frutos da missão" })).toBeVisible();

  // Arca do Embaixador: enviada com custo → despesa de marketing no Financeiro
  const arca = page.locator("section", { has: page.getByRole("heading", { name: /Arca do Embaixador/ }) });
  await arca.getByLabel("Situação").selectOption("enviada");
  await arca.getByLabel("Código de rastreio").fill("AB123456789BR");
  await arca.getByLabel("Custo da Arca (R$)").fill("45,90");
  await arca.getByRole("button", { name: "Salvar Arca" }).click();
  await expect(page.locator(".toast-tx").last()).toContainText("despesa de marketing");
  // mensagens: convocação flexionada, já com o link do painel que veio do site (token guardado cifrado)
  const msg = page.locator("section", { has: page.getByRole("heading", { name: /Mensagens para a Embaixadora/ }) });
  await expect(msg.getByLabel(/Texto da mensagem Convocação/)).toHaveValue(/a \*Embaixadora da Palavra nº 03\*[\s\S]*\/embaixador\/#f{48}[\s\S]*#publi/);
  // conteúdo combinado aqui e marcado como entregue
  await page.getByRole("button", { name: "+ Combinar conteúdo" }).click();
  const cd = page.locator("dialog[open]");
  await cd.getByLabel("Tipo").selectOption("stories");
  await cd.getByLabel("Valor (R$)").fill("50");
  await cd.getByRole("button", { name: "Combinar" }).click();
  await expect(page.locator(".toast-tx").last()).toContainText("Conteúdo combinado");
  const st = page.getByRole("row", { name: /Stories/ });
  await st.getByRole("button", { name: "Entregue" }).click();
  await page.locator("dialog[open]").getByLabel("Link da publicação").fill("https://instagram.com/p/stories1");
  await page.locator("dialog[open]").getByRole("button", { name: "Marcar como entregue" }).click();
  await expect(page.getByRole("row", { name: /Stories/ })).toContainText("Entregue · a pagar");
  await expect(msg.getByRole("link", { name: "Abrir no WhatsApp" })).toHaveAttribute("href", /^https:\/\/wa\.me\/5547988887777\?text=/);
  await msg.getByRole("button", { name: "Arca enviada" }).click();
  await expect(msg.getByLabel(/Texto da mensagem Arca enviada/)).toHaveValue(/Rastreio: AB123456789BR/);
  if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/21-embaixadora-cadastro.png`, fullPage: true });

  // no Financeiro, como despesa comercial
  await page.goto("/app/financeiro?q=repasse");
  await expect(page.getByRole("row", { name: /repasse #1.*Comissões de Embaixadores/ })).toBeVisible();
});

