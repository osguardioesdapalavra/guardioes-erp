/**
 * Custos com mais precisão que centavos.
 * Custo unitário em micro-reais (bigint, 1 = R$ 0,000001), guardado como numeric(18,6).
 * Quantidade de estoque em milésimos (bigint), guardada como numeric(14,3).
 * Valores de movimento e de nota continuam em centavos (ver money.ts).
 * Nada de float: toda conta é inteira, com arredondamento bancário (meio para o par).
 */
import { divRoundHalfEven, type Cents } from "./money";

export type Micro = bigint;

/** "0,1199" | "1.975" | "119,9000000000" → bigint na escala pedida (arredonda o excesso) */
export function parseScaled(input: string | number, scale: number): bigint {
  let s = String(input).trim().replace(/^R\$\s*/, "").replace(/\s/g, "");
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
  if (!/^-?\d+(\.\d+)?$/.test(s)) throw new Error(`Número inválido: ${input}`);
  const neg = s.startsWith("-");
  const [int, frac = ""] = s.replace("-", "").split(".");
  const digits = BigInt(int + frac);
  const value = frac.length <= scale
    ? digits * 10n ** BigInt(scale - frac.length)
    : divRoundHalfEven(digits, 10n ** BigInt(frac.length - scale));
  return neg ? -value : value;
}

export function toScaledString(v: bigint, scale: number): string {
  const neg = v < 0n, a = neg ? -v : v, d = 10n ** BigInt(scale);
  const s = `${a / d}${scale ? "." + String(a % d).padStart(scale, "0") : ""}`;
  return neg ? `-${s}` : s;
}

export const parseMicro = (v: string | number): Micro => parseScaled(v, 6);
export const microToString = (m: Micro) => toScaledString(m, 6);
export const parseMilli = (v: string | number): bigint => parseScaled(v, 3);

/** custo unitário (micro) = total em centavos ÷ quantidade (milésimos) */
export function unitCostOf(total: Cents, qtyMilli: bigint): Micro {
  if (qtyMilli <= 0n) throw new Error("quantidade precisa ser positiva");
  return divRoundHalfEven(total * 10_000n * 1000n, qtyMilli);
}

/** valor em centavos = quantidade (milésimos) × custo unitário (micro) */
export function valueOf(qtyMilli: bigint, unit: Micro): Cents {
  return divRoundHalfEven(qtyMilli * unit, 1000n * 10_000n);
}

/**
 * Divide `total` proporcionalmente aos pesos (maiores restos): as partes somam exatamente o total.
 * Pesos todos zero → divide igualmente.
 */
export function allocateProportional(total: Cents, weights: Cents[]): Cents[] {
  const n = weights.length;
  if (!n) return [];
  const sum = weights.reduce((a, b) => a + b, 0n);
  const w = sum === 0n ? weights.map(() => 1n) : weights;
  const den = sum === 0n ? BigInt(n) : sum;
  const base = w.map((x) => (total * x) / den);
  let rest = total - base.reduce((a, b) => a + b, 0n);
  const order = w.map((x, i) => ({ i, r: (total * x) % den })).sort((a, b) => (b.r > a.r ? 1 : b.r < a.r ? -1 : a.i - b.i));
  for (const { i } of order) { if (rest <= 0n) break; base[i] += 1n; rest -= 1n; }
  return base;
}

/** R$ com casas variáveis para custo unitário: "R$ 0,1199" (filamento) ou "R$ 1,975" */
export function formatCost(v: string | Micro | null | undefined, decimals = 4): string {
  if (v === null || v === undefined || v === "") return "—";
  const m = typeof v === "bigint" ? v : parseMicro(v);
  const scaled = divRoundHalfEven(m, 10n ** BigInt(6 - decimals));
  const s = toScaledString(scaled, decimals);
  const [i, f] = s.split(".");
  return `R$ ${i.replace(/\B(?=(\d{3})+(?!\d))/g, ".")},${f}`;
}

/** custo unitário com a unidade: "R$ 0,1199/g" (granel, 4 casas) ou "R$ 1,975/un" (3 casas) */
export function unitCostLabel(v: string | null | undefined, unit: string): string {
  if (v === null || v === undefined || v === "") return "—";
  const bulk = unit === "g" || unit === "ml" || unit === "m";
  return `${formatCost(v, bulk ? 4 : 3)}/${unit}`;
}

