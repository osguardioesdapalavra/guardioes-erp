/* eslint-disable @typescript-eslint/no-explicit-any -- dublês de teste do site, com JSON livre */
import { beforeEach, describe, expect, it } from "vitest";
import { seedColecaoOrigem } from "@/server/modules/catalog/seed-origem";
import { reopenEntry, saveAccount, settleEntries } from "@/server/modules/finance/finance";
import {
  addAdjustment, closeMonth, listPayouts, partnerDetail, partnersOverview, payPayout, refreshPartners, savePartnerArk, savePartnerSettings, savePartnerTax,
  type SiteCoupon, type SitePartner,
} from "@/server/modules/marketing/partners";
import { getAttachment } from "@/server/modules/files/attachments";
import { createLot, listOrders } from "@/server/modules/sales/orders";
import { fetchSitePartners, importSiteOrders, type SiteOrder, type SitePayload } from "@/server/modules/sales/site-import";
import { syncPayoutsToSite } from "@/server/modules/marketing/partner-site";
import { dailyRoutine } from "@/server/modules/marketing/monthly";
import { mailOutbox } from "@/server/modules/identity/mailer";
import { listEntriesForPayout } from "./partners-helpers";
import { runAs } from "@/server/modules/access/context";
import { importPartnersTx } from "@/server/modules/marketing/partners";
import { adminSql, makeOrg, resetDb } from "../helpers";

beforeEach(resetDb);

const cliente = { nome: "Ana", email: "ana@exemplo.com", whatsapp: "47999990000" };
const endereco = { cep: "89250-000", rua: "Rua A", numero: "10", bairro: "Centro", cidade: "Jaraguá do Sul", uf: "SC" };
const pedido = (id: string, data: string, over: Partial<SiteOrder> = {}): SiteOrder => ({
  id, kit: "k3", modo: "producao", status: "pago", mp_status: "approved", precoTabela: 109.7, preco: 109.7, freteTabela: 19.9, freteBase: 19.9, frete: 19.9,
  cupom: { codigo: "MARIA10", rotulo: "10%", descProduto: 10.97, descFrete: 0, parceiro: "p1" }, total: 118.63, lote: 2, loteNome: "Lote 2",
  cliente, endereco, pagamento: { id: 1, metodo: "pix", tipo: "bank_transfer", parcelas: 1, valor: 118.63, liquido: 117.46, data }, criado: data, ...over,
});
const maria: SitePartner = {
  id: "p1", nome: "Maria Influ", instagram: "@maria", whatsapp: "47988887777", email: "Maria@Exemplo.com", pix: "maria@pix.com", modelo: "ambos",
  descontoPct: 10, comissaoPct: 10, cupom: "MARIA10", cuponsAntigos: ["MARIAOLD"], ativo: true, token: "a".repeat(48), numero: 3, genero: "a",
  eventos: [
    { id: "e1", tipo: "reel", data: "2026-10-05", valor: 150, status: "entregue", entregueEm: "2026-10-06T15:00:00Z", link: "https://instagram.com/p/x" },
    { id: "e2", tipo: "stories", data: "2026-10-07", valor: 50, status: "combinado" },
    { id: "e3", tipo: "post", data: "2026-09-20", valor: 80, status: "pago", entregueEm: "2026-09-21T10:00:00Z" },
  ],
  pagamentos: [{ id: "g1", tipo: "comissao", valor: 5, data: "2026-10-02", obs: "adiantado" }, { id: "g2", tipo: "evento", valor: 80, data: "2026-09-22", evento: "e3" }],
};
const joao: SitePartner = { id: "p2", nome: "João Pequeno", instagram: "joao", cupom: "JOAO10", comissaoPct: 10, descontoPct: 10, ativo: true };
const cupons: SiteCoupon[] = [
  { codigo: "MARIA10", tipo: "porcentagem", valor: 10, combina: false, parceiro: "p1", ativo: true },
  { codigo: "JOAO10", tipo: "porcentagem", valor: 10, combina: false, parceiro: "p2", ativo: true },
  { codigo: "BLACK5", tipo: "fixo", valor: 5, ativo: true },
];
const payload = (ps: SiteOrder[]): SitePayload => ({ modo: "producao", pedidos: ps, kits: { k1: { frete: 19.9 }, k3: { frete: 19.9 }, k6: { frete: 0 } } });

async function setup() {
  const o = await makeOrg("Guardiões");
  await seedColecaoOrigem(o.actor);
  await createLot(o.actor, { name: "Lote 2", capacity: 200 });
  await runAs(o.actor, "sales.manage", (tx, ctx) => importPartnersTx(tx, ctx, [maria, joao], cupons));
  const acc = await saveAccount(o.actor, null, { name: "Banco", kind: "banco", openingBalance: "0" });
  return { ...o, accountId: acc.id };
}
const pdf = () => ({ name: "nf.pdf", type: "application/pdf", bytes: Buffer.from("%PDF-1.4\n%teste\n") });

describe("Embaixadores: importação, comissão e repasse do dia 10", () => {
  it("importa parceiros (sem token), cupons e conteúdos; liga o pedido pelo cupom.parceiro, pelo código ou por cupom antigo", async () => {
    const { actor } = await setup();
    await importSiteOrders(actor, payload([
      pedido("GP-00001", "2026-10-10T12:00:00-03:00"),
      pedido("GP-00002", "2026-10-11T12:00:00-03:00", { cupom: { codigo: "JOAO10", descProduto: 10.97, descFrete: 0 } }),
      pedido("GP-00003", "2026-10-12T12:00:00-03:00", { cupom: { codigo: "MARIAOLD", descProduto: 10.97, descFrete: 0 } }),
      pedido("GP-00004", "2026-10-12T12:00:00-03:00", { cupom: null, total: 129.6 }),
    ]));
    const list = await listOrders(actor);
    const by = (ref: string) => list.find((x) => x.order.externalRef === ref)!.order;
    const ov = await partnersOverview(actor);
    const m = ov.rows.find((r) => r.name === "Maria Influ")!, j = ov.rows.find((r) => r.name === "João Pequeno")!;
    expect(by("GP-00001").partnerId).toBe(m.id);
    expect(by("GP-00002").partnerId).toBe(j.id);
    expect(by("GP-00003")).toMatchObject({ partnerId: m.id, couponCode: "MARIAOLD" });
    expect(by("GP-00004").partnerId).toBeNull();
    const d = await partnerDetail(actor, m.id);
    expect(JSON.stringify(d)).not.toContain("a".repeat(48));
    expect(d.partner).toMatchObject({ instagram: "maria", email: "maria@exemplo.com", pixKey: "maria@pix.com", model: "ambos", number: 3, gender: "a" });
    expect((await partnerDetail(actor, j.id)).partner).toMatchObject({ number: null, gender: "o" });   // site antigo sem numero/genero
    expect(d.coupons.map((c) => c.code)).toEqual(["MARIA10"]);
    expect(d.contents.map((c) => [c.kind, c.status, c.paidOnSite])).toEqual([["stories", "combinado", false], ["reel", "entregue", false], ["post", "pago", true]]);
    // pagamento de comissão feito pelo painel do site: ajuste negativo (não paga duas vezes); pagamento de conteúdo não
    expect(d.adjustments.map((a) => [a.kind, a.amount])).toEqual([["pago_site", "-5.00"]]);
  });

  it("comissão = % sobre produto com desconto (sem frete), % do pedido quando vier; 7 dias a liberar; estorno zera", async () => {
    const { actor } = await setup();
    const today = new Date();
    const recent = new Date(today.getTime() - 2 * 864e5).toISOString();
    await importSiteOrders(actor, payload([
      pedido("GP-00001", "2026-10-10T12:00:00-03:00"),                                                 // 98,73 × 10% = 9,87
      pedido("GP-00002", "2026-10-11T12:00:00-03:00", { cupom: { codigo: "MARIA10", descProduto: 10.97, descFrete: 0, parceiro: "p1", comissaoPct: 15 } }),
      pedido("GP-00005", recent),                                                                       // ainda a liberar
    ]));
    await refreshPartners(actor);
    const m = (await partnersOverview(actor)).rows.find((r) => r.name === "Maria Influ")!;
    let d = await partnerDetail(actor, m.id);
    const c = (ref: number) => d.commissions.find((x) => x.number === ref)!;
    expect(d.commissions).toHaveLength(3);
    expect(d.commissions.map((x) => [x.base, x.pct, x.amount, x.state]).sort()).toEqual([
      ["98.73", "10.00", "9.87", "a_liberar"], ["98.73", "10.00", "9.87", "liberada"], ["98.73", "15.00", "14.81", "liberada"]].sort());
    expect(m).toMatchObject({ orders: 3, packs: 9 });

    // estorno antes de fechar: comissão cancelada (zero)
    await importSiteOrders(actor, payload([pedido("GP-00001", "2026-10-10T12:00:00-03:00", { mp_status: "refunded", status: "cancelado" })]));
    await refreshPartners(actor);
    d = await partnerDetail(actor, m.id);
    expect(c(1).state).toBe("cancelada");
    expect(c(1).cancelReason).toBe("Pedido estornado");
  });

  it("fechamento: todas as vendas do mês (mesmo a liberar) + conteúdos entregues + ajustes; mínimo de R$ 20 acumula; contas no dia 10", async () => {
    const { actor, accountId } = await setup();
    await savePartnerSettings(actor, { minPayout: "20", releaseDays: 7, payDay: 10, rpaInssPct: "11", rpaIrrfPct: "0", rpaIssPct: "5", roiDaysFeed: 7, roiDaysStories: 2 });
    await importSiteOrders(actor, payload([
      pedido("GP-00001", "2026-10-10T12:00:00-03:00"),
      pedido("GP-00002", "2026-10-28T12:00:00-03:00"),                                                  // libera 04/11, mas é venda de outubro: entra
      pedido("GP-00005", "2026-11-01T01:00:00-03:00"),                                                  // 1º de novembro: fica para dezembro
      pedido("GP-00003", "2026-10-11T12:00:00-03:00", { cupom: { codigo: "JOAO10", descProduto: 10.97, descFrete: 0 } }),   // João: 9,87 < 20
    ]));
    const r = await closeMonth(actor, "2026-10");
    expect(r.carried).toEqual([{ partner: "João Pequeno", total: "9.87" }]);
    expect(r.created).toHaveLength(1);
    const { rows } = await listPayouts(actor, { status: "aberto" });
    expect(rows).toHaveLength(1);
    // Maria: 2 × 9,87 (comissões de outubro) + 150 (Reel entregue) − 5 (pago pelo site) = 164,74; MEI/sem documento: sem retenção
    expect(rows[0].x).toMatchObject({ commissionAmount: "19.74", contentsAmount: "150.00", adjustmentsAmount: "-5.00", gross: "164.74", net: "164.74", dueOn: "2026-11-10" });
    // rodar de novo não duplica
    expect((await closeMonth(actor, "2026-10")).created).toEqual([]);

    // paga com NF anexada
    await payPayout(actor, { payoutId: rows[0].x.id, settledOn: "2026-11-10", accountId, paymentMethod: "Pix", docNumber: "123" }, { doc: pdf() });
    const paid = (await listPayouts(actor, { status: "pago" })).rows[0];
    expect(paid.x).toMatchObject({ status: "pago", paidOn: "2026-11-10", docNumber: "123" });
    expect(paid.files.map((f) => f.kind)).toEqual(["nf"]);
    expect((await getAttachment(actor, paid.files[0].id)).data.toString("latin1")).toContain("%PDF");

    // desfazer a baixa no Financeiro reabre o repasse; baixar de novo pelo Financeiro também conta como pago
    const e = await listEntriesForPayout(paid.x.id);
    expect(e).toHaveLength(2);   // comissões (com o ajuste) e conteúdos, em categorias diferentes
    await reopenEntry(actor, e[0].id);
    await refreshPartners(actor);
    expect((await listPayouts(actor, { status: "aberto" })).rows).toHaveLength(1);
    await settleEntries(actor, { ids: [e[0].id], settledOn: "2026-11-11", accountId });
    await refreshPartners(actor);
    expect((await listPayouts(actor, { status: "pago" })).rows[0].x.paidOn).toBe("2026-11-11");
  });

  it("estorno depois do repasse vira ajuste negativo para o próximo; saldo negativo carrega; RPA com retenções", async () => {
    const { actor, accountId } = await setup();
    await savePartnerSettings(actor, { minPayout: "20", releaseDays: 7, payDay: 10, rpaInssPct: "11", rpaIrrfPct: "0", rpaIssPct: "5", roiDaysFeed: 7, roiDaysStories: 2 });
    const j = (await partnersOverview(actor)).rows.find((r) => r.name === "João Pequeno")!;
    await savePartnerTax(actor, j.id, { taxDoc: "rpa", taxId: "123.456.789-00", legalName: "João da Silva" });
    const cj = { codigo: "JOAO10", descProduto: 10.97, descFrete: 0, parceiro: "p2" };
    await importSiteOrders(actor, payload(["GP-00001", "GP-00002", "GP-00003"].map((id, i) => pedido(id, `2026-09-1${i}T12:00:00-03:00`, { cupom: cj }))));
    await closeMonth(actor, "2026-09");
    const po = (await listPayouts(actor, { status: "aberto" })).rows[0].x;
    // 3 × 9,87 = 29,61 bruto; INSS 11% = 3,26; ISS 5% = 1,48; líquido 24,87; as retenções viram conta própria
    expect(po).toMatchObject({ gross: "29.61", inss: "3.26", irrf: "0.00", iss: "1.48", net: "24.87", taxDoc: "rpa", dueOn: "2026-10-10" });
    await payPayout(actor, { payoutId: po.id, settledOn: "2026-10-10", accountId });
    expect((await listPayouts(actor, { status: "pago" })).rows).toHaveLength(1);

    // estorno depois de pago (o arrependimento conta da entrega): comissão estornada + ajuste −9,87 esperando o próximo fechamento
    await importSiteOrders(actor, payload([pedido("GP-00001", "2026-09-10T12:00:00-03:00", { cupom: cj, mp_status: "refunded", status: "enviado" })]));
    await refreshPartners(actor);
    let d = await partnerDetail(actor, j.id);
    expect(d.commissions.find((c) => c.number === 1)!.state).toBe("estornada");
    expect(d.adjustments.find((a) => a.kind === "estorno")).toMatchObject({ amount: "-9.87", payoutId: null });
    expect((await listOrders(actor)).find((x) => x.order.number === 1)!.order.refundedAt).not.toBeNull();

    // mês com saldo negativo: nada é gerado, carrega
    await addAdjustment(actor, { partnerId: j.id, amount: "-15", description: "Desconto combinado", adjDate: "2026-10-10" });
    expect((await closeMonth(actor, "2026-10")).carried).toEqual([{ partner: "João Pequeno", total: "-15.00" }]);
    // com um ajuste positivo o mesmo mês passa do mínimo
    await addAdjustment(actor, { partnerId: j.id, amount: "40", description: "Bônus de lançamento", adjDate: "2026-10-20" });
    expect((await closeMonth(actor, "2026-10")).created).toHaveLength(1);
    d = await partnerDetail(actor, j.id);
    expect(d.payouts[0]).toMatchObject({ commissionAmount: "0.00", adjustmentsAmount: "25.00", gross: "25.00", inss: "2.75", iss: "1.25", net: "21.00" });
    // mês corrente não fecha
    await expect(closeMonth(actor, new Date().toISOString().slice(0, 7))).rejects.toMatchObject({ code: "validation" });
  });
});

describe("leitura dos Embaixadores no site", () => {
  it("lê parceiros com o token (o ERP cuida do cadastro desde 05/12): guarda só cifrado, nunca na tela", async () => {
    process.env.SITE_PEDIDOS_SENHA ??= "teste";
    const urls: string[] = [];
    const fake = (async (u: string | URL | Request) => {
      const url = String(u); urls.push(url);
      const body = url.includes("parceiros") ? { regras: {}, lista: [{ ...maria, vendas: [{ pedido: "GP-1", pct: 15 }] }] } : { cupons: [] };
      return new Response(JSON.stringify(body), { status: 200 });
    }) as typeof fetch;
    const r = await fetchSitePartners(fake);
    expect(urls.some((u) => /\/parceiros$/.test(u))).toBe(true);
    expect(r.partners[0].nome).toBe(maria.nome);
    process.env.MELHORENVIO_CLIENT_SECRET ??= "segredo-de-teste";
    const { actor } = await setup();
    await runAs(actor, "sales.manage", (tx, ctx) => importPartnersTx(tx, ctx, r.partners, []));
    const m = (await partnersOverview(actor)).rows.find((x) => x.name === maria.nome)!;
    const d = await partnerDetail(actor, m.id);
    expect(JSON.stringify(d.partner)).not.toContain("a".repeat(48));
    expect(d.panelLink).toBe(`https://osguardioesdapalavra.com.br/embaixador/#${"a".repeat(48)}`);
  });
});

describe("Arca do Embaixador", () => {
  it("enviada com custo vira despesa de marketing no dia do envio; muda junto; cancelada se não se aplica; paga não muda", async () => {
    const { actor, accountId } = await setup();
    const id = (await partnersOverview(actor)).rows.find((r) => r.name === "Maria Influ")!.id;
    const entries = async () => {
      const sql = adminSql();
      const r = await sql<{ id: string; amount: string; dueOn: string; status: string; description: string }[]>`
        select id, amount::text, due_on::text as "dueOn", status::text, description from erp.fin_entries
         where category = 'Marketing · Arca do Embaixador' and partner_ark_id = ${id} order by created_at`;
      await sql.end(); return r;
    };
    expect(await savePartnerArk(actor, id, { status: "preparando", cost: "45,90" })).toEqual({ finance: null });   // ainda não saiu: sem despesa
    expect(await entries()).toHaveLength(0);
    expect(await savePartnerArk(actor, id, { status: "enviada", sentOn: "2026-11-28", tracking: "ab 123 br", cost: "45,90" })).toEqual({ finance: "criada" });
    let [e] = await entries();
    expect(e).toMatchObject({ amount: "45.90", dueOn: "2026-11-28", status: "aberto", description: "Arca do Embaixador · Nº 03 · Maria Influ" });
    expect((await partnerDetail(actor, id)).partner).toMatchObject({ arkStatus: "enviada", arkTracking: "AB123BR", arkCost: "45.90" });
    await savePartnerArk(actor, id, { status: "entregue", sentOn: "2026-11-28", tracking: "AB123BR", cost: "52" });
    [e] = await entries();
    expect(e).toMatchObject({ amount: "52.00", status: "aberto" });
    expect(await savePartnerArk(actor, id, { status: "nao_se_aplica" })).toEqual({ finance: "cancelada" });
    expect((await entries()).map((x) => x.status)).toEqual(["cancelado"]);
    // de novo enviada, e a despesa paga: mudar o valor é recusado
    await savePartnerArk(actor, id, { status: "enviada", sentOn: "2026-11-30", cost: "40" });
    const open = (await entries()).find((x) => x.status === "aberto")!;
    await settleEntries(actor, { ids: [open.id], settledOn: "2026-11-30", accountId, paymentMethod: "Pix" });
    await expect(savePartnerArk(actor, id, { status: "enviada", sentOn: "2026-11-30", cost: "41" })).rejects.toThrow("já foi paga");
    await savePartnerArk(actor, id, { status: "entregue", sentOn: "2026-11-30", cost: "40", notes: "chegou" });   // mesma despesa: ok
  });
});

describe("repasse pago no ERP aparece no Painel do Embaixador; rotina diária fecha o mês", () => {
  const siteFake = () => {
    const calls: Record<string, any>[] = [];
    const f = (async (u: string, init?: RequestInit) => {
      const url = String(u);
      if (init?.method === "POST") {
        const d = JSON.parse(String(init.body)); calls.push(d);
        const pagamentos = d.acao === "pagamento" ? [...(maria.pagamentos ?? []), { id: "pg-erp-1", tipo: "comissao", valor: d.valor, data: d.data, obs: d.obs }] : maria.pagamentos;
        return new Response(JSON.stringify({ ok: true, parceiro: { ...maria, pagamentos } }), { status: 200 });
      }
      if (url.includes("parceiros")) return new Response(JSON.stringify({ regras: {}, lista: [maria, joao] }), { status: 200 });
      if (url.includes("cupons")) return new Response(JSON.stringify({ cupons }), { status: 200 });
      return new Response(JSON.stringify(payload([pedido("GP-00001", "2026-10-10T12:00:00-03:00"), pedido("GP-00002", "2026-10-28T12:00:00-03:00")])), { status: 200 });
    }) as unknown as typeof fetch;
    return { f, calls };
  };

  it("Pix vira pagamento [ERP] no site (o importador não desconta de novo); conteúdo vira pago; reabrir tira do site", async () => {
    process.env.SITE_PEDIDOS_SENHA = "teste";
    const { actor, accountId } = await setup();
    await importSiteOrders(actor, payload([pedido("GP-00001", "2026-10-10T12:00:00-03:00")]));
    await closeMonth(actor, "2026-10");
    const po = (await listPayouts(actor, { status: "aberto" })).rows[0].x;
    await payPayout(actor, { payoutId: po.id, settledOn: "2026-11-10", accountId, paymentMethod: "Pix" });
    const site = siteFake();
    expect(await syncPayoutsToSite(actor, site.f)).toEqual({ sent: 1, removed: 0, failed: 0 });
    expect(site.calls).toEqual([
      { acao: "evento-status", id: "p1", evento: "e1", status: "pago" },
      { acao: "pagamento", id: "p1", valor: 9.87, data: "2026-11-10", obs: `[ERP] repasse #${po.number} · comissões de 10/2026 · Pix R$ 154,87` },
    ]);
    expect(await syncPayoutsToSite(actor, site.f)).toEqual({ sent: 0, removed: 0, failed: 0 });   // já foi
    // a próxima importação traz o pagamento [ERP] de volta: não vira ajuste negativo
    await runAs(actor, "sales.manage", (tx, ctx) => importPartnersTx(tx, ctx, [{ ...maria, pagamentos: [...(maria.pagamentos ?? []),
      { id: "pg-erp-1", tipo: "comissao", valor: 9.87, data: "2026-11-10", obs: "[ERP] repasse #1" }] }], cupons));
    const m = (await partnersOverview(actor)).rows.find((r) => r.name === "Maria Influ")!;
    expect((await partnerDetail(actor, m.id)).adjustments.filter((a) => a.kind === "pago_site")).toHaveLength(1);   // só o antigo do site
    // desfazer a baixa: o pagamento sai do site
    for (const e of await listEntriesForPayout(po.id)) await reopenEntry(actor, e.id);
    await refreshPartners(actor);
    expect(await syncPayoutsToSite(actor, site.f)).toEqual({ sent: 0, removed: 1, failed: 0 });
    expect(site.calls.at(-1)).toEqual({ acao: "pagamento-excluir", id: "p1", pagamento: "pg-erp-1" });
  });

  it("rotina diária: traz o site, fecha o mês anterior sozinha (com o resumo por e-mail) e não duplica", async () => {
    process.env.SITE_PEDIDOS_SENHA = "teste";
    const { actor } = await setup();
    await savePartnerSettings(actor, { minPayout: "20", releaseDays: 7, payDay: 10, rpaInssPct: "0", rpaIrrfPct: "0", rpaIssPct: "0", roiDaysFeed: 7, roiDaysStories: 2,
      reportEmails: "peixe.rony@gmail.com\nVandooo@gmail.com, peixe.rony@gmail.com" });
    const site = siteFake();
    mailOutbox.clear();
    const r1 = await dailyRoutine(site.f);
    expect(r1).toHaveLength(1);
    expect(r1[0], JSON.stringify(r1)).toMatchObject({ site: "ok" });
    expect((r1[0].closed as { payouts: number }).payouts, JSON.stringify(r1)).toBeGreaterThan(0);
    const created = (await listPayouts(actor, { status: "todos" })).rows;
    expect(created.length).toBeGreaterThan(0);   // outubro (e novembro, se a data de hoje permitir) fechados sem ninguém abrir a tela
    const to = mailOutbox.all().filter((m) => m.subject.startsWith("Repasses dos Embaixadores")).map((m) => m.to);
    expect(to).toHaveLength(3);   // quem fechou + os dois sócios, sem repetir
    expect(to).toEqual(expect.arrayContaining(["peixe.rony@gmail.com", "vandooo@gmail.com"]));
    await expect(savePartnerSettings(actor, { minPayout: "20", releaseDays: 7, payDay: 10, rpaInssPct: "0", rpaIrrfPct: "0", rpaIssPct: "0", roiDaysFeed: 7, roiDaysStories: 2,
      reportEmails: "nao-e-email" })).rejects.toThrow("E-mail inválido: nao-e-email");
    await dailyRoutine(site.f);
    expect((await listPayouts(actor, { status: "todos" })).rows).toHaveLength(created.length);
  });
});
