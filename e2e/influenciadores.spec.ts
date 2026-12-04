/** Influenciadores: importa do site (falso), fecha o mês, paga o repasse com NF anexada. */
import { expect, test } from "@playwright/test";

test("comissão do influenciador vira repasse no dia 10 e é paga com NF", async ({ page }) => {
  await page.goto("/entrar");
  await page.getByLabel("E-mail").fill("daniel@e2e.test");
  await page.getByLabel("Senha").fill("Guardioes#2026");
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/app$/);

  await page.locator(".side").getByRole("link", { name: "Influenciadores" }).click();
  await page.getByRole("button", { name: "Importar do site" }).click();
  await expect(page.locator(".toast-tx").last()).toContainText("Importado do site");
  const row = page.getByRole("row", { name: /Maria Influenciadora/ });
  await expect(row).toContainText("MARIAE2E");
  await expect(row).toContainText("9");   // 3 kits de 3

  // o fechamento de outubro pode já ter rodado sozinho ao abrir a tela; rodar de novo não duplica
  await page.getByRole("button", { name: "Fechar mês" }).click();
  const dlg = page.locator("dialog[open]");
  await dlg.getByLabel("Mês").selectOption("2026-10");
  await dlg.getByRole("button", { name: "Fechar o mês" }).click();
  await expect(page.locator("dialog[open]")).toHaveCount(0);

  await page.getByRole("navigation", { name: "Influenciadores" }).getByRole("link", { name: /Repasses/ }).click();
  const rep = page.getByRole("row", { name: /Maria Influenciadora/ });
  // 3 × 9,87 (comissão) + 100 (Reel) = 129,61
  await expect(rep).toContainText("129,61");
  await rep.getByRole("button", { name: "Pagar" }).click();
  const pay = page.locator("dialog[open]");
  await pay.getByLabel("Número da NF ou RPA").fill("2026/77");
  await pay.getByLabel(/^NF ou RPA/).setInputFiles({ name: "nf.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n% nota\n") });
  await pay.getByRole("button", { name: "Confirmar pagamento" }).click();
  // a janela fecha sozinha e o repasse sai da lista "A pagar"
  await expect(page.getByRole("row", { name: /Maria Influenciadora/ })).toHaveCount(0);

  await page.goto("/app/influenciadores/repasses?s=pago");
  const paid = page.getByRole("row", { name: /Maria Influenciadora/ });
  await expect(paid.getByRole("link", { name: "NF", exact: true })).toBeVisible();
  const href = await paid.getByRole("link", { name: "NF", exact: true }).getAttribute("href");
  const r = await page.request.get(href!);
  expect(r.headers()["content-type"]).toBe("application/pdf");

  await paid.getByRole("link", { name: "Maria Influenciadora" }).click();
  await expect(page.getByRole("row", { name: /#\d+/ }).filter({ hasText: "Paga" }).first()).toBeVisible();

  // no Financeiro, como despesa comercial
  await page.goto("/app/financeiro?q=repasse");
  await expect(page.getByRole("row", { name: /repasse #1.*Comissões de influenciadores/ })).toBeVisible();
});
