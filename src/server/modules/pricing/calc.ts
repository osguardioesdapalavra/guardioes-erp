/**
 * Formação de preço · cálculo puro (roda no navegador e no servidor, sem banco).
 *
 * Método (Sebrae): markup divisor. Tudo o que "sai do preço" é % DO PREÇO de venda;
 * valores em reais por venda (produção, tarifa fixa, frete pago pelo vendedor, embalagem) entram somados.
 *   lucro(P) = P·(1−desconto) − custos em R$ − taxa do canal(P) − P·(1−desconto)·Σ%
 * Preço mínimo = P com lucro zero; preço sugerido = P com lucro = meta% do que se recebe.
 * Como canais têm faixas (Shopee, TikTok, frete do ML a partir de R$ 79), resolve por bisseção.
 * Falha de produção multiplica o custo de produzir (custo ÷ (1 − falha)), não é % do preço.
 */

export type Tier = { from: number; pct: number; fixed: number; ship: number };
export type Channel = {
  key: string;
  label: string;
  on: boolean;
  /** faixas de preço do canal: comissão %, tarifa fixa R$ e frete pago por você R$ (por pedido) */
  tiers: Tier[];
  /** pagamento (cartão/Pix) % */
  payPct: number;
  /** comissão de vendedor/embaixador % */
  sellerPct: number;
  /** anúncios/impulsionamento % */
  adsPct: number;
  /** desconto/cupom médio % */
  discountPct: number;
  /** outros % (ex.: risco da consignação, quebra no PDV) */
  extraPct: number;
  /** usa embalagem de envio (caixa/envelope) */
  ships: boolean;
  /** vendido na rota comercial (visita ao lojista): o custo da rota entra por pacote */
  route?: boolean;
  /** frete grátis a partir de N pacotes: você paga a etiqueta (R$ por pedido). Abaixo disso o cliente paga o frete. */
  freeShip?: { fromPacks: number; cost: number } | null;
  note?: string;
};
export type Offer = { key: string; label: string; packs: number; prices: Record<string, number | null> };
export type Costs = {
  filamentKg: number;     // R$ por kg
  gramsPerPiece: number;  // g por Guardião (com suporte)
  minutesPerPiece: number;// minutos de máquina por Guardião
  printerHour: number;    // depreciação + manutenção por hora (R$)
  printerWatts: number;   // consumo médio (W)
  kwh: number;            // tarifa R$/kWh
  failPct: number;        // falha de produção %
  sachet: number;         // pacotinho (sachê) R$
  card: number;           // ficha R$
  cleanMinutes?: number;  // limpeza da figura: tirar suporte, acabamento (min) — cenários antigos não têm
  packMinutes: number;    // embalagem por pacote (min)
  hourValue: number;      // valor da sua hora R$
  shipPack: number;       // embalagem de envio por pedido R$
};
export type Rates = {
  taxPct: number;       // Simples (faixa 3, Anexo II: 6,15% a 8,08%)
  invisiblePct: number; // margem invisível
  warrantyPct: number;  // garantia
  fixedPct: number;     // rateio das despesas fixas no preço
  profitPct: number;    // lucro desejado
  fixedMonthly: number; // despesas fixas do mês R$ (para o ponto de equilíbrio)
};
/** Rota comercial (visitas a lojistas): (km × R$/km + dias × almoço + pernoites × (hotel + janta)) ÷ pacotes vendidos na rota */
export type Route = {
  kmMonth: number;    // km rodados no mês
  perKm: number;      // R$ por km (combustível + manutenção)
  days: number;       // dias de rota no mês
  meal: number;       // almoço por dia de rota
  nights: number;     // pernoites no mês
  nightCost: number;  // hotel (teto) + janta por pernoite
  packsMonth: number; // pacotes vendidos NA ROTA no mês (lojistas e igrejas), não o total
};
export type Scenario = { costs: Costs; rates: Rates; channels: Channel[]; offers: Offer[]; route?: Route };

/** cenário eficiente do Daniel (30/12/2026): 3x por semana, bate-volta, ~2.000 km, meta de 1.320 pacotes na rota */
export const DEFAULT_ROUTE: Route = { kmMonth: 2000, perKm: 1.5, days: 13, meal: 50, nights: 0, nightCost: 350, packsMonth: 1320 };
export const ROUTE_PRESETS: { label: string; route: Partial<Route> }[] = [
  { label: "3x/semana, bate-volta", route: { kmMonth: 2000, days: 13, nights: 0 } },
  { label: "Diária, bate-volta", route: { kmMonth: 2500, days: 22, nights: 0 } },
  { label: "3x/semana + 1 pernoite", route: { kmMonth: 2000, days: 13, nights: 4 } },
  { label: "Diária + 2 pernoites", route: { kmMonth: 2500, days: 22, nights: 8 } },
];
export function routeMonthly(r: Route | undefined) {
  if (!r) return 0;
  return r.kmMonth * r.perKm + r.days * r.meal + r.nights * r.nightCost;
}
/** custo da rota por pacote vendido na rota */
export function routePerPack(r: Route | undefined) {
  if (!r || r.packsMonth <= 0) return 0;
  return routeMonthly(r) / r.packsMonth;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** custo de UM pacote, decomposto */
export function packCost(c: Costs) {
  const filament = (c.gramsPerPiece * c.filamentKg) / 1000;
  const hours = c.minutesPerPiece / 60;
  const machine = hours * c.printerHour;
  const energy = hours * (c.printerWatts / 1000) * c.kwh;
  const piece = filament + machine + energy;
  const fail = Math.min(Math.max(c.failPct, 0), 90) / 100;
  const failure = piece / (1 - fail) - piece;
  const cleanLabor = ((c.cleanMinutes ?? 0) / 60) * c.hourValue;
  const packLabor = (c.packMinutes / 60) * c.hourValue;
  const labor = cleanLabor + packLabor;
  const total = piece + failure + c.sachet + c.card + labor;
  return { filament, machine, energy, failure, sachet: c.sachet, card: c.card, cleanLabor, packLabor, labor, total };
}

export function tierAt(ch: Channel, price: number): Tier {
  const ts = [...ch.tiers].sort((a, b) => a.from - b.from);
  let t: Tier = ts[0] ?? { from: 0, pct: 0, fixed: 0, ship: 0 };
  for (const x of ts) if (price >= x.from) t = x;
  return t;
}

export type Result = {
  price: number; received: number; production: number; packaging: number; channelFee: number; channelShip: number; route: number;
  tax: number; payment: number; seller: number; ads: number; reserves: number; extra: number; fixedShare: number;
  contribution: number; contributionPct: number | null; profit: number; profitPct: number | null; roas: number | null;
  breakEvenPacks: number | null;
};

/** o que acontece com um preço P num canal */
export function evaluate(s: Scenario, ch: Channel, offer: Offer, price: number): Result {
  const unit = packCost(s.costs).total;
  const received = price * (1 - ch.discountPct / 100);
  const t = tierAt(ch, price);
  const channelFee = received * (t.pct / 100) + t.fixed;
  const free = ch.freeShip && ch.freeShip.fromPacks > 0 && offer.packs >= ch.freeShip.fromPacks ? ch.freeShip.cost : 0;
  const channelShip = t.ship + free;
  const production = unit * offer.packs;
  const route = ch.route ? routePerPack(s.route) * offer.packs : 0;
  const packaging = ch.ships ? s.costs.shipPack : 0;
  const tax = received * (s.rates.taxPct / 100);
  const payment = received * (ch.payPct / 100);
  const seller = received * (ch.sellerPct / 100);
  const ads = received * (ch.adsPct / 100);
  const reserves = received * ((s.rates.invisiblePct + s.rates.warrantyPct) / 100);
  const extra = received * (ch.extraPct / 100);
  const contribution = received - production - packaging - channelFee - channelShip - route - tax - payment - seller - ads - reserves - extra;
  const fixedShare = received * (s.rates.fixedPct / 100);
  const profit = contribution - fixedShare;
  // ROAS de equilíbrio: anúncio paga se cada R$ 1 investido trouxer mais que 1 ÷ (margem antes do anúncio)
  const beforeAds = received > 0 ? (contribution + ads) / received : 0;
  const perPack = offer.packs > 0 ? contribution / offer.packs : 0;
  return {
    price, received, production, packaging, channelFee, channelShip, route, tax, payment, seller, ads, reserves, extra, fixedShare,
    contribution, contributionPct: received > 0 ? contribution / received : null,
    profit, profitPct: received > 0 ? profit / received : null,
    roas: beforeAds > 0 ? 1 / beforeAds : null,
    breakEvenPacks: perPack > 0 && s.rates.fixedMonthly > 0 ? Math.ceil(s.rates.fixedMonthly / perPack) : null,
  };
}

/** menor preço que entrega lucro ≥ meta (fração do recebido). null = impossível nesse canal (as % passam de 100%). */
export function solvePrice(s: Scenario, ch: Channel, offer: Offer, targetPct: number): number | null {
  const keep = 1 - ch.discountPct / 100;
  if (keep <= 0) return null;
  const goal = (p: number) => { const e = evaluate(s, ch, offer, p); return e.profit - e.received * targetPct; };
  const maxP = 10_000;
  if (goal(maxP) < 0) return null;
  // faixas criam degraus: procura o primeiro preço viável por varredura grossa, depois refina
  let lo = 0, hi = maxP;
  for (let p = 1; p <= maxP; p = p < 200 ? p + 1 : p * 1.05) { if (goal(p) >= 0) { hi = p; break; } lo = p; }
  for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (goal(m) >= 0) hi = m; else lo = m; }
  return Math.ceil(hi * 100) / 100;
}

/** arredonda para o "preço de vitrine" logo acima (,90) */
export function charm(p: number) {
  const base = Math.floor(p);
  const c = base + 0.9;
  return c >= p ? r2(c) : r2(base + 1.9);
}

export type Cell = { channel: Channel; current: Result | null; min: number | null; suggested: number | null; suggestedCharm: number | null };

export function table(s: Scenario, offerKey: string): Cell[] {
  const offer = s.offers.find((o) => o.key === offerKey) ?? s.offers[0];
  if (!offer) return [];
  return s.channels.filter((c) => c.on).map((ch) => {
    const p = offer.prices[ch.key];
    const min = solvePrice(s, ch, offer, 0);
    const suggested = solvePrice(s, ch, offer, s.rates.profitPct / 100);
    return { channel: ch, current: p && p > 0 ? evaluate(s, ch, offer, p) : null, min, suggested, suggestedCharm: suggested === null ? null : charm(suggested) };
  });
}

/** alíquota efetiva do Simples pela receita dos últimos 12 meses (Anexo II, indústria) */
export const ANEXO_II = [
  { upTo: 180_000, rate: 4.5, deduct: 0 },
  { upTo: 360_000, rate: 7.8, deduct: 5_940 },
  { upTo: 720_000, rate: 10, deduct: 13_860 },
  { upTo: 1_800_000, rate: 11.2, deduct: 22_500 },
  { upTo: 3_600_000, rate: 14.7, deduct: 85_500 },
  { upTo: 4_800_000, rate: 30, deduct: 720_000 },
];
export function simplesRate(rbt12: number) {
  if (rbt12 <= 0) return { faixa: 1, rate: 4.5 };
  const i = ANEXO_II.findIndex((f) => rbt12 <= f.upTo);
  const f = ANEXO_II[i === -1 ? ANEXO_II.length - 1 : i];
  return { faixa: (i === -1 ? ANEXO_II.length - 1 : i) + 1, rate: Math.round(((rbt12 * f.rate / 100 - f.deduct) / rbt12) * 10000) / 100 };
}

// ------------------------------------------------------------------ padrões (pesquisa 07/12/2026)

export const DEFAULT_RATES: Rates = { taxPct: 8.08, invisiblePct: 11, warrantyPct: 4, fixedPct: 0, profitPct: 15, fixedMonthly: 0 };

/** comissão de vendedor usada quando não há vendedor cadastrado (canais com venda por pessoa) */
export const SELLER_DEFAULT = 10;
export const SELLER_CHANNELS = ["manual", "revenda", "consignacao"];

export function defaultChannels(): Channel[] {
  const ch = (key: string, label: string, tiers: Tier[], extra: Partial<Channel> = {}): Channel =>
    ({ key, label, on: true, tiers, payPct: 0, sellerPct: 0, adsPct: 0, discountPct: 0, extraPct: 0, ships: true, ...extra });
  return [
    ch("site", "Site", [{ from: 0, pct: 0, fixed: 0, ship: 0 }],
      { payPct: 4.98, freeShip: { fromPacks: 6, cost: 18.63 }, note: "Mercado Pago: cartão à vista 4,98% na hora (Pix 0,99%). Kit 1 e kit 3: frete pago pelo cliente. Kit 6: frete grátis, você paga a etiqueta. Cupom de Embaixador entra em vendedor e desconto." }),
    ch("site_embaixador", "Site · Embaixador", [{ from: 0, pct: 0, fixed: 0, ship: 0 }],
      { payPct: 4.98, sellerPct: 10, discountPct: 10, freeShip: { fromPacks: 6, cost: 18.63 }, note: "Venda no site com cupom de Embaixador: o cliente ganha o desconto do cupom e o Embaixador recebe a comissão." }),
    ch("mercado_livre", "Mercado Livre", [{ from: 0, pct: 11.5, fixed: 0, ship: 14.45 }, { from: 79, pct: 11.5, fixed: 0, ship: 18.15 }],
      { note: "Clássico 11,5% (Premium 16,5%), pelas suas vendas reais. Desde 02/03/2026 o envio é cobrado de você em toda venda, por unidade do anúncio." }),
    ch("shopee", "Shopee", [{ from: 0, pct: 20, fixed: 4, ship: 0 }, { from: 80, pct: 14, fixed: 16, ship: 0 }, { from: 100, pct: 14, fixed: 20, ship: 0 }, { from: 200, pct: 14, fixed: 26, ship: 0 }],
      { note: "CNPJ, 2026: frete grátis obrigatório já incluso na comissão. Tarifa fixa por item." }),
    ch("tiktok", "TikTok Shop", [{ from: 0, pct: 10, fixed: 4, ship: 0 }, { from: 50, pct: 6, fixed: 6, ship: 0 }],
      { note: "Desde 15/07/2026. O programa de frete soma +6% (teto R$ 50) se você aderir." }),
    ch("amazon", "Amazon", [{ from: 0, pct: 14, fixed: 0, ship: 0 }], { on: false, note: "Valores aproximados: confira na sua conta antes de usar." }),
    ch("revenda", "Revenda", [{ from: 0, pct: 0, fixed: 0, ship: 0 }],
      { payPct: 0.99, sellerPct: SELLER_DEFAULT, route: true, ships: false, note: "Venda a lojas (atacado), entregue na rota: o custo da rota entra por pacote. O lojista costuma vender a ~2× o que paga." }),
    ch("consignacao", "Consignação", [{ from: 0, pct: 0, fixed: 0, ship: 0 }],
      { payPct: 0.99, sellerPct: SELLER_DEFAULT, extraPct: 5, route: true, ships: false, note: "Como revenda (com a rota), mais 5% de risco (perda, avaria, estoque parado no ponto)." }),
    ch("manual", "Venda direta", [{ from: 0, pct: 0, fixed: 0, ship: 0 }],
      { payPct: 0.99, sellerPct: SELLER_DEFAULT, ships: false, note: "WhatsApp, Instagram, eventos e feiras. Pix 0,99%; maquininha de cartão: ajuste o pagamento." }),
  ];
}
