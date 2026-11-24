/**
 * Quantidades de estoque como texto decimal (até 3 casas). A conta é feita pelo
 * Postgres em numeric; aqui só validamos e normalizamos a entrada.
 */
import { DomainError } from "./errors";

const RE = /^-?\d{1,11}(\.\d{1,3})?$/;

export function parseQty(input: unknown, opts: { field?: string; allowNegative?: boolean; allowZero?: boolean } = {}): string {
  const field = opts.field ?? "qty";
  let s = String(input ?? "").trim().replace(/\s/g, "");
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
  if (!RE.test(s)) throw new DomainError("validation", "Quantidade inválida (use até 3 casas decimais).", { [field]: "Quantidade inválida." });
  const neg = s.startsWith("-");
  const isZero = /^-?0+(\.0+)?$/.test(s);
  if (neg && !opts.allowNegative) throw new DomainError("validation", "A quantidade deve ser positiva.", { [field]: "Use um valor positivo." });
  if (isZero && !opts.allowZero) throw new DomainError("validation", "A quantidade não pode ser zero.", { [field]: "Não pode ser zero." });
  return isZero ? "0" : s.replace(/^(-?)0+(?=\d)/, "$1");
}

/** Mostra 1234.500 como "1.234,5" (sem zeros à direita), com a unidade. */
export function formatQty(v: string | number | null | undefined, unit = ""): string {
  if (v === null || v === undefined) return "—";
  const [i, f = ""] = String(v).split(".");
  const neg = i.startsWith("-");
  const int = i.replace("-", "").replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  const frac = f.replace(/0+$/, "");
  return `${neg ? "-" : ""}${int}${frac ? "," + frac : ""}${unit ? " " + unit : ""}`;
}

/** Código de erro do Postgres, mesmo quando embrulhado pelo Drizzle. */
export function pgError(e: unknown): { code?: string; constraint?: string } {
  const err = e as { code?: string; constraint_name?: string; cause?: { code?: string; constraint_name?: string } };
  return { code: err?.code ?? err?.cause?.code, constraint: err?.constraint_name ?? err?.cause?.constraint_name };
}

