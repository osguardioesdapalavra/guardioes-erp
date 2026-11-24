/** Erros de domínio com código estável (usado pela API e pela interface). */
export type ErrorCode =
  | "validation" | "unauthenticated" | "forbidden" | "not_found"
  | "conflict" | "rate_limited" | "invalid_state" | "idempotency_mismatch";

const STATUS: Record<ErrorCode, number> = {
  validation: 422, unauthenticated: 401, forbidden: 403, not_found: 404,
  conflict: 409, rate_limited: 429, invalid_state: 409, idempotency_mismatch: 422,
};

export class DomainError extends Error {
  constructor(public code: ErrorCode, message: string, public fields?: Record<string, string>) {
    super(message);
    this.name = "DomainError";
  }
  get status() { return STATUS[this.code]; }
}

export const isDomainError = (e: unknown): e is DomainError => e instanceof DomainError;

/** Traduz violações de unicidade do Postgres em conflito legível. */
export function fromPg(e: unknown, uniqueMessage: string): never {
  const err = e as { code?: string; cause?: { code?: string } };
  const code = err?.code ?? err?.cause?.code;
  if (code === "23505") throw new DomainError("conflict", uniqueMessage);
  throw e;
}

