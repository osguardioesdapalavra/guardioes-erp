/** ERP como painel único dos pedidos do site (09/12/2026): ERP → site (fila), desfazer envio, cópia do envio do site, conferência e aviso HMAC. */
import { createHmac } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { listItems } from "@/server/modules/catalog/catalog";
import { seedColecaoOrigem } from "@/server/modules/catalog/seed-origem";
import { listBalances, moveStock } from "@/server/modules/inventory/inventory";
import { getCompany, listCompanies } from "@/server/modules/organizations/organizations";
import { advanceOrder, getOrder, listOrders, setOrderNote, undoShipment } from "@/server/modules/sales/orders";
import { compareSite, runSiteCheck } from "@/server/modules/sales/site-check";
import { syncFromSite, type SiteOrder } from "@/server/modules/sales/site-import";
import { flushSiteOutbox } from "@/server/modules/sales/site-outbox";
import { archiveCheckout } from "@/server/modules/sales/recovery";
import { adminSql, makeOrg, resetDb } from "../helpers";

beforeEach(resetDb);
const ENV = { ...process.env };
beforeAll(() => { process.env.SITE_PEDIDOS_SENHA = "senha-de-teste-123"; });
afterAll(() => { process.env = ENV; });

/** Site de mentira com as mesmas regras do /pedidos (GET lista; POST enviado/reabrir/nota/arquivar). "fora" simula o site fora do ar. */
function fakeSite(pedidos: SiteOrder[]) {
  const store = new Map(pedidos.map((p) => [p.id, structuredClone(p)]));
  const calls: { acao: string; id?: string }[] = [];
  const state = { fora: false };
  const fetcher = (async (url: string, init?: RequestInit) => {
    if (state.fora) throw new TypeError("fetch failed");
    const u = String(url);
    if (!init?.method || init.method === "GET") {
      if (u.endsWith("/pedidos")) return Response.json({ pedidos: [...store.values()], modo: "producao", kits: { k1: { frete: 19.9 }, k3: { frete: 19.9 } } });
      return Response.json({});
    }
    const d = JSON.parse(String(init.body));
    calls.push({ acao: d.acao, id: d.id });
    if (d.acao === "buscar-cpfs") return Response.json({ ok: true, consultados: 0, achados: 0 });
    const p = store.get(d.id); if (!p) return Response.json({ erro: "Pedido não encontrado" }, { status: 404 });
    if (d.acao === "enviado") { p.status = "enviado"; p.rastreio = d.rastreio; }
    else if (d.acao === "reabrir") { p.status = p.mp_status === "approved" ? "pago" : "aguardando"; delete p.rastreio; }
    else if (d.acao === "nota") p.nota = d.nota;
    else if (d.acao === "arquivar") p.arquivado = true;
    else if (d.acao === "desarquivar") delete p.arquivado;
    return Response.json({ ok: true });
  }) as unknown as typeof fetch;
  return { store, calls, state, fetcher };
}

const cliente = { nome: "Ana Souza", email: "ana@x.com", whatsapp: "47999990000" };
const endereco = { cep: "89250-000", rua: "Rua A", numero: "10", bairro: "Centro", cidade: "Jaraguá do Sul", uf: "SC" };
const pago = (id: string, over: Partial<SiteOrder> = {}): SiteOrder => ({ id, kit: "k1", modo: "producao", status: "pago", mp_status: "approved",
  preco: 39.9, precoTabela: 39.9, freteTabela: 19.9, freteBase: 19.9, frete: 19.9, total: 59.8, cliente, endereco,
  pagamento: { id: 1, metodo: "pix", tipo: "bank_transfer", parcelas: 1, valor: 59.8, liquido: 59.8, data: new Date().toISOString() }, criado: new Date().toISOString(), ...over });

async function setup(stock = "10") {
  const o = await makeOrg("Guardiões");
  await seedColecaoOrigem(o.actor);
  const [company] = await listCompanies(o.actor);
  const unit = (await getCompany(o.actor, company.id)).units[0].id;
  const all = await listItems(o.actor);
  const id = (sku: string) => all.find((r) => r.item.sku === sku)!.item.id;
  await moveStock(o.actor, { itemId: id("PACOTE-ORIGEM"), unitId: unit, kind: "entrada", qty: stock, unitCost: "7.29", reason: "teste" });
  await moveStock(o.actor, { itemId: id("ENVELOPE-ENVIO"), unitId: unit, kind: "entrada", qty: "10", unitCost: "1", reason: "teste" });
  const packs = async () => Number((await listBalances(o.actor)).find((b) => b.sku === "PACOTE-ORIGEM")!.onHand);
  return { ...o, unit, packs };
}
const orderOf = async (actor: Parameters<typeof listOrders>[0], ref: string) => (await listOrders(actor)).find((r) => r.order.externalRef === ref)!.order;

describe("ERP → site", () => {
  it("marcar enviado no ERP muda o site para enviado com o mesmo rastreio; desfazer volta o site para pago e devolve o estoque", async () => {
    const o = await setup();
    const site = fakeSite([pago("GP-AAAAA", { plaquinha: true, plaquinhaDe: 7, lote: 1, loteNome: "Lote Fundador" }), pago("GP-BBBBB")]);
    await syncFromSite(o.actor, site.fetcher, { light: true });
    const a = await orderOf(o.actor, "GP-AAAAA");
    expect(a.plateNo).toBe(7);
    expect((await orderOf(o.actor, "GP-BBBBB")).kind).toBe("pronta_entrega");
    const before = await o.packs();

    // o advanceOrder manda direto (fetch global): troca o fetch global pelo site de mentira durante o teste
    const realFetch = globalThis.fetch; globalThis.fetch = site.fetcher;
    try {
      await advanceOrder(o.actor, a.id, "pronto");
      await advanceOrder(o.actor, a.id, "enviado", { trackingCode: "BR123456789BR" });
      expect(site.store.get("GP-AAAAA")).toMatchObject({ status: "enviado", rastreio: "BR123456789BR" });
      expect(await o.packs()).toBe(before - 1);

      await undoShipment(o.actor, a.id, "marquei errado");
      expect(site.store.get("GP-AAAAA")!.status).toBe("pago");
      expect(site.store.get("GP-AAAAA")!.rastreio).toBeUndefined();
      expect(await o.packs()).toBe(before);
      const d = await getOrder(o.actor, a.id);
      expect(d.order).toMatchObject({ status: "pronto", trackingCode: null });
      expect(d.reservations.every((x) => x.r.status === "ativa")).toBe(true);
      // e dá para enviar de novo
      await advanceOrder(o.actor, a.id, "enviado", { trackingCode: "BR999" });
      expect(site.store.get("GP-AAAAA")).toMatchObject({ status: "enviado", rastreio: "BR999" });
      expect(await o.packs()).toBe(before - 1);

      await setOrderNote(o.actor, a.id, "Embrulhar para presente");
      expect(site.store.get("GP-AAAAA")!.nota).toBe("Embrulhar para presente");
    } finally { globalThis.fetch = realFetch; }
    // a importação seguinte não desfaz nada do ERP
    await syncFromSite(o.actor, site.fetcher, { light: true });
    expect((await orderOf(o.actor, "GP-AAAAA")).status).toBe("enviado");
    expect(Number((await adminSql()`select count(*)::int n from erp.site_outbox where status = 'pendente'`)[0].n)).toBe(0);
  });

  it("site fora do ar: o envio fica na fila, o pedido avisa e a próxima rodada reenvia", async () => {
    const o = await setup();
    const site = fakeSite([pago("GP-CCCCC")]);
    await syncFromSite(o.actor, site.fetcher, { light: true });
    const c = await orderOf(o.actor, "GP-CCCCC");
    site.state.fora = true;
    const realFetch = globalThis.fetch; globalThis.fetch = site.fetcher;
    try {
      await advanceOrder(o.actor, c.id, "pronto");
      await advanceOrder(o.actor, c.id, "enviado", { trackingCode: "BR555" });   // o ERP envia mesmo com o site fora
    } finally { globalThis.fetch = realFetch; }
    expect((await orderOf(o.actor, "GP-CCCCC")).status).toBe("enviado");
    const [q] = await adminSql()`select status, attempts, last_error from erp.site_outbox where external_ref = 'GP-CCCCC'`;
    expect(q).toMatchObject({ status: "pendente", attempts: 1 });
    expect(q.last_error).toContain("site");
    expect(site.store.get("GP-CCCCC")!.status).toBe("pago");
    // enquanto há pendência, a importação não "copia" nem desfaz nada
    site.state.fora = false;
    const r = await flushSiteOutbox(o.actor, { fetcher: site.fetcher, force: true });
    expect(r).toMatchObject({ sent: 1, failed: 0 });
    expect(site.store.get("GP-CCCCC")).toMatchObject({ status: "enviado", rastreio: "BR555" });
    // reenviar não duplica (nada pendente)
    expect((await flushSiteOutbox(o.actor, { fetcher: site.fetcher, force: true })).sent).toBe(0);
  });

  it("transição: enviado no /pedidos do site entra enviado no ERP (com estoque e rastreio), sem voltar ao site", async () => {
    const o = await setup();
    const site = fakeSite([pago("GP-DDDDD")]);
    await syncFromSite(o.actor, site.fetcher, { light: true });
    const before = await o.packs();
    Object.assign(site.store.get("GP-DDDDD")!, { status: "enviado", rastreio: "BR777" });
    const r = await syncFromSite(o.actor, site.fetcher, { light: true });
    expect(r.shippedFromSite).toEqual(["GP-DDDDD"]);
    expect(await orderOf(o.actor, "GP-DDDDD")).toMatchObject({ status: "enviado", trackingCode: "BR777" });
    expect(await o.packs()).toBe(before - 1);
    expect(site.calls.filter((c) => c.acao === "enviado")).toHaveLength(0);
  });

  it("arquivar em Recuperar vendas arquiva no site também", async () => {
    const o = await setup();
    const site = fakeSite([pago("GP-EEEEE", { status: "aguardando", mp_status: null, pagamento: undefined })]);
    await syncFromSite(o.actor, site.fetcher, { light: true });
    const [row] = await adminSql()`select id from erp.site_checkouts where external_ref = 'GP-EEEEE'`;
    const realFetch = globalThis.fetch; globalThis.fetch = site.fetcher;
    try { await archiveCheckout(o.actor, row.id, true); } finally { globalThis.fetch = realFetch; }
    expect(site.store.get("GP-EEEEE")!.arquivado).toBe(true);
    expect((await adminSql()`select archived_at from erp.site_checkouts where id = ${row.id}`)[0].archived_at).not.toBeNull();
  });
});

describe("conferência site × ERP", () => {
  it("bate quando é igual e lista o que não bate", async () => {
    const o = await setup();
    const site = fakeSite([pago("GP-F1"), pago("GP-F2")]);
    await syncFromSite(o.actor, site.fetcher, { light: true });
    const ok = await runSiteCheck(o.actor, { fetcher: site.fetcher, save: "always" });
    expect(ok).toMatchObject({ ok: true, site: { paid: 2, shipped: 0 }, erp: { paid: 2, shipped: 0, toShip: 2, packsToShip: 2 } });
    // alguém marcou enviado no site e o pedido novo ainda não foi importado
    site.store.set("GP-F3", pago("GP-F3"));
    Object.assign(site.store.get("GP-F2")!, { status: "enviado", rastreio: "X" });
    const bad = await runSiteCheck(o.actor, { fetcher: site.fetcher });
    expect(bad).toMatchObject({ ok: false, onlySite: ["GP-F3"], shippedSiteOnly: ["GP-F2"] });
    const [last] = await adminSql()`select ok from erp.site_checks order by checked_at desc limit 1`;
    expect(last.ok).toBe(false);
  });

  it("compara rastreio e ignora teste, outro modo e estornados", () => {
    const p = (id: string, x: Partial<SiteOrder> = {}) => pago(id, x);
    const c = compareSite({ modo: "producao", pedidos: [p("A", { status: "enviado", rastreio: "br 1" }), p("T", { teste: true }), p("M", { modo: "teste" }), p("R", { mp_status: "refunded" })] },
      [{ ref: "A", status: "entregue", tracking: "BR1", refunded: false, kit: "k1" }], { pending: 0, old: 0 });
    expect(c).toMatchObject({ ok: true, site: { paid: 1, shipped: 1 }, erp: { paid: 1, shipped: 1 } });
    // já entregue: rastreio diferente não acusa; a caminho: acusa
    const p2 = [p("B", { status: "enviado", rastreio: "XYZ" })];
    expect(compareSite({ modo: "producao", pedidos: p2 }, [{ ref: "B", status: "entregue", tracking: null, refunded: false, kit: "k1" }], { pending: 0, old: 0 }).ok).toBe(true);
    expect(compareSite({ modo: "producao", pedidos: p2 }, [{ ref: "B", status: "enviado", tracking: "ABC", refunded: false, kit: "k1" }], { pending: 0, old: 0 }).trackingDiff).toEqual(["B"]);
  });
});

describe("aviso do site (HMAC)", () => {
  it("aceita assinatura certa, recusa errada e aviso velho", async () => {
    process.env.SITE_WEBHOOK_SECRET = "segredo-de-teste-com-32-caracteres!!";
    const { POST } = await import("@/app/api/site/aviso/route");
    const body = (ts: string) => JSON.stringify({ id: "GP-XYZ12", evento: "pagamento", ts });
    const sign = (b: string, k = process.env.SITE_WEBHOOK_SECRET!) => `sha256=${createHmac("sha256", k).update(b).digest("hex")}`;
    const req = (b: string, sig: string) => new Request("http://x/api/site/aviso", { method: "POST", body: b, headers: { "x-assinatura": sig } });
    const b1 = body(new Date().toISOString());
    expect((await POST(req(b1, sign(b1, "outro-segredo-qualquer-de-32-chars")))).status).toBe(401);
    const old = body(new Date(Date.now() - 10 * 60_000).toISOString());
    expect((await POST(req(old, sign(old)))).status).toBe(400);
    // assinatura certa: 202 (a importação roda depois da resposta; aqui fora do Next o after() não roda)
    const res = await POST(req(b1, sign(b1))).catch((e: Error) => e);
    if (res instanceof Response) expect(res.status).toBe(202);
    else expect(String(res)).toMatch(/after|request scope/i);
  });
});
