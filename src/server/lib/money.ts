/**
 * Dinheiro em centavos inteiros (bigint). Nunca usar number/float para valores.
 * No banco, valores ficam em numeric(14,2) e entram/saem como string.
 */
export type Cents = bigint;

/** "1.234,56" | "1234.56" | "R$ 49,90" | 49.9 (só literais) → centavos */
export function parseMoney(input: string | number): Cents {
  let s = String(input).trim().replace(/^R\$\s*/, "").replace(/\s/g, "");
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
  if (!/^-?\d+(\.\d{1,2})?$/.test(s)) throw new Error(`Valor monetário inválido: ${input}`);
  const neg = s.startsWith("-");
  const [int, frac = ""] = s.replace("-", "").split(".");
  const cents = BigInt(int) * 100n + BigInt(frac.padEnd(2, "0"));
  return neg ? -cents : cents;
}

/** centavos → "1234.56" (formato para numeric no banco) */
export function toDecimalString(c: Cents): string {
  const neg = c < 0n, a = neg ? -c : c;
  return `${neg ? "-" : ""}${a / 100n}.${String(a % 100n).padStart(2, "0")}`;
}

export function formatBRL(c: Cents): string {
  const neg = c < 0n, a = neg ? -c : c;
  const int = (a / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${neg ? "-" : ""}R$ ${int},${String(a % 100n).padStart(2, "0")}`;
}

/** Arredondamento bancário (meio para o par) de num/den. */
export function divRoundHalfEven(num: bigint, den: bigint): bigint {
  if (den === 0n) throw new Error("divisão por zero");
  const sign = (num < 0n) !== (den < 0n) ? -1n : 1n;
  const n = num < 0n ? -num : num, d = den < 0n ? -den : den;
  const q = n / d, r = n % d, twice = r * 2n;
  const up = twice > d || (twice === d && q % 2n === 1n);
  return sign * (up ? q + 1n : q);
}

/** valor × percentual (ex.: "4.99" = 4,99%) com arredondamento bancário */
export function percentOf(c: Cents, percent: string): Cents {
  const [i, f = ""] = percent.split(".");
  const scale = 10n ** BigInt(f.length);
  const p = BigInt(i + f);
  return divRoundHalfEven(c * p, 100n * scale);
}

/** Divide um valor em n partes que somam exatamente o total (parcelas, rateios). */
export function allocate(total: Cents, parts: number): Cents[] {
  const n = BigInt(parts), base = total / n, rest = total - base * n;
  return Array.from({ length: parts }, (_, i) => base + (BigInt(i) < rest ? 1n : 0n));
}

