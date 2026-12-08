/** Cupom do site com desconto no produto + desconto no frete (08/12/2026): importação, rótulo, DRE e relatório por cupom. */
import { beforeEach, describe, expect, it } from "vitest";
import { runAs } from "@/server/modules/access/context";
import { seedColecaoOrigem } from "@/server/modules/catalog/seed-origem";
import { couponReport, monthResult } from "@/server/modules/insights/finance-insights";
import { couponLabel, freightPctOf, importPartnersTx } from "@/server/modules/marketing/partners";
import { createLot, listOrders } from "@/server/modules/sales/orders";
import { importSiteOrders, type SiteOrder } from "@/server/modules/sales/site-import";
import { adminSql, makeOrg, resetDb } from "../helpers";

beforeEach(resetDb);

const cupons = [
  { codigo: "NATAL10", tipo: "porcentagem", valor: 10, freteDesc: 100, incluiFrete: false, ativo: true },   // 10% + frete grátis
  { codigo: "MEIOFRETE", tipo: "porcentagem", valor: 0, freteDesc: 50, incluiFrete: false, ativo: true },  // só 50% no frete
  { codigo: "ANTIGO15", tipo: "porcentagem", valor: 15, incluiFrete: true, ativo: true },                  // antigo, sem freteDesc
  { codigo: "CINCO", tipo: "fixo", valor: 5, freteDesc: 100, ativo: true },
  { codigo: "FRETEGRATIS", tipo: "frete", valor: 0, ativo: true },
];

describe("cupom com desconto no produto + no frete", () => {
  it("lê freteDesc (e a regra antiga quando falta) e monta o rótulo igual ao site", () => {
    expect(cupons.map(freightPctOf)).toEqual([100, 50, 15, 100, 100]);
    expect(couponLabel({ kind: "porcentagem", value: 10, freightPct: 100 })).toBe("10% de desconto + frete grátis");
    expect(couponLabel({ kind: "porcentagem", value: 0, freightPct: 50 })).toBe("50% off no frete");
    expect(couponLabel({ kind: "fixo", value: 5, freightPct: 100 })).toBe("R$ 5,00 de desconto + frete grátis");
    expect(couponLabel({ kind: "porcentagem", value: 15, freightPct: 0 })).toBe("15% de desconto");
    expect(couponLabel({ kind: "frete", value: 0, freightPct: 100 })).toBe("Frete grátis");
  });

  it("importa os cupons, o pedido combinado e separa as duas linhas na DRE e no relatório", async () => {
    const o = await makeOrg("Guardiões");
    await seedColecaoOrigem(o.actor);
    await createLot(o.actor, { name: "Lote Fundador", capacity: 6 });
    await runAs(o.actor, "sales.manage", (tx, ctx) => importPartnersTx(tx, ctx, [], cupons));
    const rows = await adminSql()`select code, kind, value::text, freight_pct::text as fp from erp.coupons where org_id = ${o.org.orgId} order by code`;
    expect(Object.fromEntries(rows.map((r) => [r.code, r.fp]))).toEqual({ ANTIGO15: "15.00", CINCO: "100.00", FRETEGRATIS: "100.00", MEIOFRETE: "50.00", NATAL10: "100.00" });

    // kit 3 a R$ 99,90 + frete R$ 19,90; NATAL10: 9,99 no produto + 19,90 no frete → paga 89,91
    const hoje = new Date().toISOString();
    const pedido: SiteOrder = { id: "GP-NATAL", kit: "k3", modo: "producao", status: "pago", mp_status: "approved", precoTabela: 99.9, preco: 99.9,
      freteTabela: 19.9, freteBase: 19.9, frete: 0, cupom: { codigo: "NATAL10", rotulo: "10% de desconto + frete grátis", descProduto: 9.99, descFrete: 19.9 },
      total: 89.91, cliente: { nome: "Ana", email: "ana@x.com", whatsapp: "47999990000" },
      endereco: { cep: "89250-000", rua: "Rua A", numero: "10", bairro: "Centro", cidade: "Jaraguá do Sul", uf: "SC" },
      pagamento: { id: 9, metodo: "pix", tipo: "bank_transfer", parcelas: 1, valor: 89.91, liquido: 89.91, data: hoje }, criado: hoje };
    const r = await importSiteOrders(o.actor, { modo: "producao", pedidos: [pedido], kits: { k3: { frete: 19.9 } } });
    expect(r.created).toEqual(["GP-NATAL"]);
    const [ord] = await listOrders(o.actor);
    expect(ord.order).toMatchObject({ subtotal: "99.90", discount: "9.99", shipping: "0.00", total: "89.91", couponCode: "NATAL10" });

    const { cur } = await monthResult(o.actor);
    expect(cur.received).toBe(8991n);
    expect(cur.gross).toBe(8991n + 999n + 1990n);                               // preço cheio: 99,90 + 19,90
    expect(cur.deductionsOther).toContainEqual({ category: "Descontos e cupons (no produto)", v: 999n });
    expect(cur.variableCats).toContainEqual({ category: "Frete subsidiado por cupom", v: 1990n });

    const rep = await couponReport(o.actor);
    expect(rep.list).toHaveLength(1);
    expect(rep.list[0]).toMatchObject({ code: "NATAL10", orders: 1, product: 999n, freight: 1990n, revenue: 8991n, label: "10% de desconto + frete grátis" });
    expect(rep.tot.product + rep.tot.freight).toBe(2989n);
  });
});
