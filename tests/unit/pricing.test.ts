import { describe, expect, it } from "vitest";
import { charm, defaultChannels, evaluate, packCost, routeMonthly, routePerPack, simplesRate, solvePrice, table, DEFAULT_RATES, DEFAULT_ROUTE, type Scenario } from "@/server/modules/pricing/calc";

const base = (): Scenario => ({
  costs: { filamentKg: 120, gramsPerPiece: 15, minutesPerPiece: 80, printerHour: 1, printerWatts: 200, kwh: 0.9, failPct: 10,
    sachet: 1.98, card: 1.38, packMinutes: 2, hourValue: 30, shipPack: 1 },
  rates: { ...DEFAULT_RATES, fixedMonthly: 500 },
  channels: defaultChannels(),
  offers: [{ key: "KIT-1", label: "1 pacote", packs: 1, prices: { site: 39.9, mercado_livre: 29.9, shopee: 39.9, tiktok: 39.9, revenda: 29.9, consignacao: 29.9, manual: 39.9 } },
           { key: "KIT-3", label: "3 pacotes", packs: 3, prices: { site: 109.7, mercado_livre: 149.7 } }],
});

describe("formação de preço", () => {
  it("custo do pacote: falha multiplica o custo de produzir, não o preço", () => {
    const c = packCost(base().costs);
    expect(c.filament).toBeCloseTo(1.8);
    expect(c.machine).toBeCloseTo(80 / 60);
    expect(c.energy).toBeCloseTo((80 / 60) * 0.2 * 0.9);
    const piece = c.filament + c.machine + c.energy;
    expect(c.failure).toBeCloseTo(piece / 0.9 - piece);
    expect(c.labor).toBeCloseTo(1);
    expect(c.total).toBeCloseTo(piece / 0.9 + 1.98 + 1.38 + 1);
  });

  it("mão de obra: limpeza da figura + embalagem do pacote pela hora (cenário antigo sem limpeza não quebra)", () => {
    // R$ 2.500 + 36,4% ÷ 176 h = R$ 19,38/h; 2 min de limpeza + 1 de embalagem = 3 min
    const c = packCost({ ...base().costs, hourValue: 19.38, cleanMinutes: 2, packMinutes: 1 });
    expect(c.cleanLabor).toBeCloseTo(0.646, 3);
    expect(c.packLabor).toBeCloseTo(0.323, 3);
    expect(c.labor).toBeCloseTo(0.969, 3);
    expect(packCost(base().costs).cleanLabor).toBe(0);
  });

  it("Mercado Livre real: R$ 29,90 recebe R$ 12,01 antes de custos (tarifa 11,5% + envio 14,45)", () => {
    const s = base();
    const ml = { ...s.channels.find((c) => c.key === "mercado_livre")!, tiers: [{ from: 0, pct: 11.505, fixed: 0, ship: 14.45 }] };
    const r = evaluate(s, ml, s.offers[0], 29.9);
    expect(r.received - r.channelFee - r.channelShip).toBeCloseTo(12.01, 1);
  });

  it("faixas: Shopee muda a tarifa a partir de R$ 80", () => {
    const s = base();
    const sh = s.channels.find((c) => c.key === "shopee")!;
    expect(evaluate(s, sh, s.offers[0], 79).channelFee).toBeCloseTo(79 * 0.2 + 4);
    expect(evaluate(s, sh, s.offers[0], 80).channelFee).toBeCloseTo(80 * 0.14 + 16);
  });

  it("preço mínimo zera o lucro e o sugerido entrega a meta", () => {
    const s = base();
    for (const ch of s.channels) {
      const min = solvePrice(s, ch, s.offers[0], 0)!;
      expect(min).not.toBeNull();
      expect(evaluate(s, ch, s.offers[0], min).profit).toBeGreaterThanOrEqual(-0.01);
      expect(evaluate(s, ch, s.offers[0], min - 0.05).profit).toBeLessThan(0.01);
      const sug = solvePrice(s, ch, s.offers[0], 0.15)!;
      const e = evaluate(s, ch, s.offers[0], sug);
      expect(e.profit / e.received).toBeGreaterThanOrEqual(0.1499);
    }
  });

  it("markup divisor: sem tarifas fixas, preço = custo ÷ (1 − Σ%)", () => {
    const s = base();
    s.rates = { ...s.rates, taxPct: 8, invisiblePct: 11, warrantyPct: 4, profitPct: 15, fixedPct: 0 };
    const ch = { ...s.channels.find((c) => c.key === "manual")!, payPct: 2, sellerPct: 0, ships: false };
    const cost = packCost(s.costs).total;
    expect(solvePrice(s, ch, s.offers[0], 0.15)!).toBeCloseTo(cost / (1 - 0.40), 1);
  });

  it("impossível quando as % passam de 100%", () => {
    const s = base();
    const ch = { ...s.channels[0], adsPct: 90 };
    expect(solvePrice(s, ch, s.offers[0], 0)).toBeNull();
  });

  it("tabela, ,90 e ponto de equilíbrio", () => {
    const s = base();
    const t = table(s, "KIT-1");
    expect(t.length).toBe(s.channels.filter((c) => c.on).length);
    expect(charm(31.2)).toBe(31.9);
    expect(charm(31.95)).toBe(32.9);
    const site = t.find((c) => c.channel.key === "site")!.current!;
    expect(site.breakEvenPacks).toBe(Math.ceil(500 / site.contribution));
    expect(site.roas).toBeCloseTo(1 / ((site.contribution + site.ads) / site.received));
  });

  it("Simples Anexo II: faixa 3 vai de 6,15% a 8,08%", () => {
    expect(simplesRate(400_000).faixa).toBe(3);
    expect(simplesRate(720_000).rate).toBeCloseTo(8.08, 2);
    expect(simplesRate(360_001).rate).toBeCloseTo(6.15, 1);
    expect(simplesRate(100_000)).toEqual({ faixa: 1, rate: 4.5 });
  });

  it("rota comercial: linha própria só nos canais de rota, dividida pelos pacotes vendidos na rota", () => {
    expect(routeMonthly(DEFAULT_ROUTE)).toBe(3650);                       // 2.000 × 1,50 + 13 × 50
    expect(routePerPack(DEFAULT_ROUTE)).toBeCloseTo(3650 / 1320);         // R$ 2,77
    expect(routeMonthly({ ...DEFAULT_ROUTE, kmMonth: 2500, days: 22, nights: 8 })).toBe(7650);
    const s = { ...base(), route: { ...DEFAULT_ROUTE } };
    const offer = { key: "CX", label: "15 pacotes", packs: 15, prices: { revenda: 358.5, site: 500 } };
    const rev = evaluate(s, s.channels.find((c) => c.key === "revenda")!, offer, 358.5);
    expect(rev.route).toBeCloseTo((3650 / 1320) * 15);
    const site = evaluate(s, s.channels.find((c) => c.key === "site")!, offer, 500);
    expect(site.route).toBe(0);
    // sem rota no cenário (cenário antigo): nada muda
    expect(evaluate(base(), base().channels.find((c) => c.key === "revenda")!, offer, 358.5).route).toBe(0);
  });

  it("frete grátis do site: só a partir de 6 pacotes você paga a etiqueta", () => {
    const s = base();
    const site = s.channels.find((c) => c.key === "site")!;
    const k1 = evaluate(s, site, { key: "K1", label: "1", packs: 1, prices: {} }, 39.9);
    const k6 = evaluate(s, site, { key: "K6", label: "6", packs: 6, prices: {} }, 174.9);
    expect(k1.channelShip).toBe(0);
    expect(k6.channelShip).toBeCloseTo(18.63);
  });
});
