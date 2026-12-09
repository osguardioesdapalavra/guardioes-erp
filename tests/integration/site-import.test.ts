import { beforeEach, describe, expect, it } from "vitest";
import { seedColecaoOrigem } from "@/server/modules/catalog/seed-origem";
import { createLot, getOrder, listLots, listOrders } from "@/server/modules/sales/orders";
import { explode, importSiteOrders, syncFromSite, type SiteOrder, type SitePayload } from "@/server/modules/sales/site-import";
import { makeOrg, resetDb } from "../helpers";

beforeEach(resetDb);

async function setup() {
  const o = await makeOrg("Guardiões");
  await seedColecaoOrigem(o.actor);
  await createLot(o.actor, { name: "Lote Fundador", capacity: 6 });
  return o;
}

const cliente = { nome: "Ana Compradora", email: "ana@exemplo.com", whatsapp: "47999990000" };
const endereco = { cep: "89250-000", rua: "Rua A", numero: "10", bairro: "Centro", cidade: "Jaraguá do Sul", uf: "SC" };
const pg = (data: string, liquido = 37.9) => ({ id: 111, metodo: "pix", tipo: "bank_transfer", parcelas: 1, valor: 59.8, liquido, data });

// antes de 17/11: sem precoTabela/frete/freteBase/freteTabela
const antigo: SiteOrder = { id: "GP-ANTGO", kit: "k1", modo: "producao", status: "pago", mp_status: "approved", preco: 39.9, total: 59.8,
  lote: 1, loteNome: "Lote Fundador", plaquinha: true, cupom: null, cliente, endereco, pagamento: pg("2026-10-26T10:00:00-03:00"), criado: "2026-10-26T09:50:00-03:00" };
// Black Friday + cupom de 10% no produto + frete grátis da campanha no kit 3
const black: SiteOrder = { id: "GP-BLACK", kit: "k3", modo: "producao", status: "pago", mp_status: "approved",
  precoTabela: 109.7, preco: 99, campanha: "black-friday-2026", black: true, freteTabela: 19.9, freteBase: 0, frete: 0,
  cupom: { codigo: "AMIGO10", rotulo: "10%", descProduto: 9.9, descFrete: 0 }, total: 89.1, lote: 2, loteNome: "Lote 2",
  cliente, endereco, pagamento: { ...pg("2026-11-28T12:00:00-03:00", 85.0), valor: 89.1 }, criado: "2026-11-28T11:58:00-03:00" };
const teste: SiteOrder = { id: "GP-TESTE", kit: "kt", teste: true, modo: "producao", mp_status: "approved", preco: 1, total: 1, cliente, endereco, criado: "2026-11-17T10:00:00Z" };
const aguardando: SiteOrder = { ...antigo, id: "GP-AGUAR", status: "aguardando", mp_status: null, pagamento: undefined };
const outroModo: SiteOrder = { ...antigo, id: "GP-SANDB", modo: "teste" };
const furado: SiteOrder = { ...antigo, id: "GP-FURAD", frete: 19.9, total: 70 };   // 39,90 + 19,90 ≠ 70

const payload = (ps: SiteOrder[]): SitePayload => ({ modo: "producao", pedidos: ps, kits: { k1: { frete: 19.9 }, k3: { frete: 19.9 }, k6: { frete: 0 } } });

describe("importação dos pedidos do site (somente leitura)", () => {
  it("explode o preço também nos pedidos antigos (fórmulas do cupons-integracao.md)", () => {
    expect(explode(antigo, 19.9)).toMatchObject({ precoTabela: 3990n, preco: 3990n, descProduto: 0n, frete: 1990n, freteBase: 1990n, freteTabela: 1990n, total: 5980n, ok: true });
    expect(explode(black)).toMatchObject({ precoTabela: 10970n, preco: 9900n, descProduto: 990n, freteTabela: 1990n, freteBase: 0n, frete: 0n, total: 8910n, ok: true });
    expect(explode(furado).ok).toBe(false);
  });

  it("traz só os pagos de produção, no lote certo, com cupom, campanha e líquido do Mercado Pago; repetir não duplica", async () => {
    const { actor } = await setup();
    const r = await importSiteOrders(actor, payload([antigo, black, teste, aguardando, outroModo, furado]));
    expect(r.created.sort()).toEqual(["GP-ANTGO", "GP-BLACK"]);
    expect(r.lotsCreated).toEqual(["Lote 2"]);
    expect(r.problems).toEqual([expect.stringContaining("GP-FURAD")]);

    const list = await listOrders(actor);
    expect(list).toHaveLength(2);
    const b = list.find((x) => x.order.externalRef === "GP-BLACK")!.order;
    expect(b).toMatchObject({ channel: "site", status: "pago", subtotal: "99.00", discount: "9.90", shipping: "0.00", total: "89.10", paymentRef: "111" });
    expect(b.priceDetail).toMatchObject({ precoTabela: "109.70", descontoCampanha: "10.70", campanha: "black-friday-2026", freteSubsidiadoCampanha: "19.90",
      cupom: { codigo: "AMIGO10", descProduto: "9.90" }, pagamento: { liquido: 85 } });
    const a = list.find((x) => x.order.externalRef === "GP-ANTGO")!.order;
    expect(a).toMatchObject({ subtotal: "39.90", shipping: "19.90", total: "59.80" });
    expect(a.notes).toContain("plaquinha");
    const { events } = await getOrder(actor, a.id);
    expect(events.map((e) => e.e.toStatus)).toEqual(["aberto", "pago"]);
    const lots = await listLots(actor);
    expect(lots.find((l) => l.name === "Lote Fundador")!.paid).toBe(1);

    const again = await importSiteOrders(actor, payload([antigo, black]));
    expect(again.created).toEqual([]);
    expect(again.skipped).toBe(2);
    expect(await listOrders(actor)).toHaveLength(2);
  });

  it("estorno no site cancela no ERP; sem a variável a importação avisa em vez de quebrar", async () => {
    const { actor } = await setup();
    await importSiteOrders(actor, payload([antigo]));
    const r = await importSiteOrders(actor, payload([{ ...antigo, mp_status: "refunded", status: "cancelado" }]));
    expect(r.canceled).toEqual(["GP-ANTGO"]);
    expect((await listOrders(actor))[0].order.status).toBe("cancelado");

    const old = process.env.SITE_PEDIDOS_SENHA;
    delete process.env.SITE_PEDIDOS_SENHA;
    const s = await syncFromSite(actor);
    expect(s.problems[0]).toContain("SITE_PEDIDOS_SENHA");
    process.env.SITE_PEDIDOS_SENHA = "senha-de-teste-123";
    const fake = (async () => new Response(JSON.stringify(payload([black])), { status: 200 })) as unknown as typeof fetch;
    expect((await syncFromSite(actor, fake)).created).toEqual(["GP-BLACK"]);
    const denied = (async () => new Response("{}", { status: 401 })) as unknown as typeof fetch;
    expect((await syncFromSite(actor, denied)).problems[0]).toContain("recusou a senha");
    if (old === undefined) delete process.env.SITE_PEDIDOS_SENHA; else process.env.SITE_PEDIDOS_SENHA = old;
  });
});

describe("CPF dos pedidos do site", () => {
  it("importa o CPF válido e completa depois o pedido que veio sem (sem sobrescrever o que já tem)", async () => {
    const o = await setup();
    const semCpf: SiteOrder = { ...antigo, id: "GP-SEMCPF" };
    const comCpf: SiteOrder = { ...antigo, id: "GP-COMCPF", cliente: { ...cliente, cpf: "529.982.247-25" } };
    const invalido: SiteOrder = { ...antigo, id: "GP-CPFINV", cliente: { ...cliente, cpf: "111.111.111-11" } };
    await importSiteOrders(o.actor, payload([semCpf, comCpf, invalido]));
    const doc = async (ref: string) => (await listOrders(o.actor)).find((x) => x.order.externalRef === ref)?.order.customerDoc ?? null;
    expect(await doc("GP-COMCPF")).toBe("52998224725");
    expect(await doc("GP-SEMCPF")).toBeNull();
    expect(await doc("GP-CPFINV")).toBeNull();
    // o site achou o CPF do pagador no Mercado Pago: a próxima importação completa
    await importSiteOrders(o.actor, payload([{ ...semCpf, cliente: { ...cliente, cpf: "39053344705" } }, { ...comCpf, cliente: { ...cliente, cpf: "39053344705" } }]));
    expect(await doc("GP-SEMCPF")).toBe("39053344705");
    expect(await doc("GP-COMCPF")).toBe("52998224725");
  });
});

describe("pronta entrega (a partir de 09/12/2026)", () => {
  it("pedido sem lote entra como Pronta entrega, sem lote; o antigo com lote continua Pré-venda do lote", async () => {
    const o = await setup();
    const pronta: SiteOrder = { ...antigo, id: "GP-PRONT", lote: null, loteNome: "", plaquinha: false, pagamento: pg("2026-12-09T10:00:00-03:00"), criado: "2026-12-09T09:58:00-03:00" };
    const r = await importSiteOrders(o.actor, payload([antigo, pronta]));
    expect(r.created.sort()).toEqual(["GP-ANTGO", "GP-PRONT"]);
    expect(r.lotsCreated).toEqual([]);
    const rows = await listOrders(o.actor);
    const by = (ref: string) => rows.find((x) => x.order.externalRef === ref)!;
    expect(by("GP-PRONT").order).toMatchObject({ kind: "pronta_entrega", lotId: null });
    expect(by("GP-PRONT").lotName ?? null).toBeNull();
    expect(by("GP-ANTGO").order.kind).toBe("pre_venda");
    expect(by("GP-ANTGO").lotName).toBe("Lote Fundador");
  });
});
