/**
 * Validação de CPF e CNPJ.
 * O CNPJ aceita o formato alfanumérico da Receita Federal (IN RFB 2.229/2024,
 * em vigor desde julho de 2026): 12 posições com letras A–Z ou dígitos e
 * 2 dígitos verificadores numéricos. Cada caractere vale (código ASCII − 48),
 * o que mantém o cálculo idêntico ao do CNPJ só numérico.
 */

export function normalizeCnpj(input: string): string {
  return input.toUpperCase().replace(/[.\-/\s]/g, "");
}

export function isValidCnpj(input: string): boolean {
  const c = normalizeCnpj(input);
  if (!/^[0-9A-Z]{12}[0-9]{2}$/.test(c)) return false;
  if (/^(\d)\1{13}$/.test(c)) return false;
  const val = (ch: string) => ch.charCodeAt(0) - 48;
  const dv = (base: string) => {
    let peso = 2, soma = 0;
    for (let i = base.length - 1; i >= 0; i--) {
      soma += val(base[i]) * peso;
      peso = peso === 9 ? 2 : peso + 1;
    }
    const r = soma % 11;
    return r < 2 ? 0 : 11 - r;
  };
  const d1 = dv(c.slice(0, 12));
  const d2 = dv(c.slice(0, 12) + d1);
  return c.slice(12) === `${d1}${d2}`;
}

export function formatCnpj(c: string): string {
  const n = normalizeCnpj(c);
  return n.length === 14 ? `${n.slice(0, 2)}.${n.slice(2, 5)}.${n.slice(5, 8)}/${n.slice(8, 12)}-${n.slice(12)}` : c;
}

export function normalizeCpf(input: string): string { return input.replace(/\D/g, ""); }

export function isValidCpf(input: string): boolean {
  const c = normalizeCpf(input);
  if (!/^\d{11}$/.test(c) || /^(\d)\1{10}$/.test(c)) return false;
  const dv = (len: number) => {
    let soma = 0;
    for (let i = 0; i < len; i++) soma += Number(c[i]) * (len + 1 - i);
    const r = (soma * 10) % 11;
    return r === 10 ? 0 : r;
  };
  return dv(9) === Number(c[9]) && dv(10) === Number(c[10]);
}

export const UFS = ["AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA", "MT", "MS", "MG", "PA", "PB",
  "PR", "PE", "PI", "RJ", "RN", "RS", "RO", "RR", "SC", "SP", "SE", "TO"] as const;

