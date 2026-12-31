import { describe, expect, it } from "vitest";
import { signupAllowed } from "@/server/modules/identity/signup-policy";
import { allocate, divRoundHalfEven, formatBRL, parseMoney, percentOf, toDecimalString } from "@/server/lib/money";
import { formatCnpj, isValidCnpj, isValidCpf } from "@/server/lib/documentos";
import { hashPassword, hashToken, newToken, verifyPassword } from "@/server/lib/crypto";
import { ALL_PERMISSIONS, DEFAULT_ROLES, isPermission } from "@/server/modules/access/permissions";
import { stableStringify } from "@/server/modules/platform/idempotency";
import { slugify } from "@/server/modules/organizations/organizations";

describe("dinheiro (centavos inteiros)", () => {
  it("lê formatos brasileiros e decimais", () => {
    expect(parseMoney("R$ 49,90")).toBe(4990n);
    expect(parseMoney("1.234,56")).toBe(123456n);
    expect(parseMoney("1234.5")).toBe(123450n);
    expect(parseMoney("-0,01")).toBe(-1n);
    expect(() => parseMoney("12,345")).toThrow();
    expect(() => parseMoney("abc")).toThrow();
  });
  it("não sofre com o erro de ponto flutuante", () => {
    expect(parseMoney("0.1") + parseMoney("0.2")).toBe(parseMoney("0.3"));
  });
  it("formata para BRL e para o banco", () => {
    expect(formatBRL(1234567n)).toBe("R$ 12.345,67");
    expect(formatBRL(-5n)).toBe("-R$ 0,05");
    expect(toDecimalString(4990n)).toBe("49.90");
  });
  it("arredonda meio para o par (bancário)", () => {
    expect(divRoundHalfEven(5n, 2n)).toBe(2n);   // 2,5 → 2
    expect(divRoundHalfEven(7n, 2n)).toBe(4n);   // 3,5 → 4
    expect(divRoundHalfEven(-7n, 2n)).toBe(-4n);
  });
  it("calcula percentuais (taxa de 4,99% sobre R$ 39,90)", () => {
    expect(percentOf(3990n, "4.99")).toBe(199n);   // 199,101 centavos → 199
  });
  it("divide em parcelas que somam exatamente o total", () => {
    const p = allocate(10000n, 3);
    expect(p).toEqual([3334n, 3333n, 3333n]);
    expect(p.reduce((a, b) => a + b, 0n)).toBe(10000n);
  });
});

describe("documentos", () => {
  it("valida CNPJ numérico", () => {
    expect(isValidCnpj("11.222.333/0001-81")).toBe(true);
    expect(isValidCnpj("11.222.333/0001-82")).toBe(false);
    expect(isValidCnpj("00000000000000")).toBe(false);
    expect(isValidCnpj("123")).toBe(false);
  });
  it("valida CNPJ alfanumérico (exemplo oficial da Receita)", () => {
    expect(isValidCnpj("12.ABC.345/01DE-35")).toBe(true);
    expect(isValidCnpj("12abc34501de35")).toBe(true);
    expect(isValidCnpj("12.ABC.345/01DE-36")).toBe(false);
    expect(isValidCnpj("12.ABC.345/01DE-3X")).toBe(false);
    expect(formatCnpj("12ABC34501DE35")).toBe("12.ABC.345/01DE-35");
  });
  it("valida CPF", () => {
    expect(isValidCpf("529.982.247-25")).toBe(true);
    expect(isValidCpf("529.982.247-24")).toBe(false);
    expect(isValidCpf("111.111.111-11")).toBe(false);
  });
});

describe("senhas e tokens", () => {
  it("gera hash scrypt e verifica", async () => {
    const h = await hashPassword("Guardioes#2026");
    expect(h.startsWith("scrypt$")).toBe(true);
    expect(await verifyPassword("Guardioes#2026", h)).toBe(true);
    expect(await verifyPassword("guardioes#2026", h)).toBe(false);
    expect(await verifyPassword("x", "lixo")).toBe(false);
  });
  it("tokens são únicos e só o hash é guardado", () => {
    const a = newToken(), b = newToken();
    expect(a).not.toBe(b);
    expect(a.length).toBeGreaterThanOrEqual(43);
    expect(hashToken(a)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashToken(a)).not.toContain(a);
  });
});

describe("permissões e papéis padrão", () => {
  it("todos os papéis padrão usam apenas permissões do catálogo", () => {
    for (const r of DEFAULT_ROLES) for (const p of r.permissions) expect(isPermission(p), `${r.key}: ${p}`).toBe(true);
  });
  it("cobre os 13 papéis pedidos na especificação", () => {
    expect(DEFAULT_ROLES.map((r) => r.key)).toEqual(["admin", "diretor", "gerente_comercial", "vendedor",
      "gerente_industrial", "operador_producao", "almoxarife", "comprador", "financeiro", "contador",
      "expedicao", "atendimento", "auditor"]);
  });
  it("admin tem tudo; operador não mexe em fiscal nem financeiro", () => {
    const by = Object.fromEntries(DEFAULT_ROLES.map((r) => [r.key, new Set(r.permissions)]));
    expect(by.admin.size).toBe(ALL_PERMISSIONS.length);
    for (const p of ["fiscal.manage", "finance.manage", "finance.approve", "team.manage", "roles.manage"]) {
      expect(by.operador_producao.has(p as never)).toBe(false);
    }
  });
  it("auditor só lê", () => {
    const auditor = DEFAULT_ROLES.find((r) => r.key === "auditor")!;
    expect(auditor.permissions.every((p) => p.endsWith(".read") || p === "crm.team")).toBe(true);
  });
});

describe("utilitários", () => {
  it("stableStringify independe da ordem das chaves", () => {
    expect(stableStringify({ b: 1, a: { d: 2, c: 3 } })).toBe(stableStringify({ a: { c: 3, d: 2 }, b: 1 }));
  });
  it("slugify", () => {
    expect(slugify("Guardiões da Palavra")).toBe("guardioes-da-palavra");
    expect(slugify("Tutty & Jope!")).toBe("tutty-jope");
    expect(slugify("!!!")).toBe("org");
  });
});

describe("cadastro restrito (SIGNUP_ALLOWLIST)", () => {
  it("aberto quando a lista está vazia", () => {
    expect(signupAllowed("qualquer@x.com", "")).toBe(true);
    expect(signupAllowed("qualquer@x.com", undefined)).toBe(true);
  });
  it("só e-mails da lista, sem diferenciar maiúsculas", () => {
    const l = "Daniel@Exemplo.com, outro@x.com";
    expect(signupAllowed("daniel@exemplo.com", l)).toBe(true);
    expect(signupAllowed(" OUTRO@x.com ", l)).toBe(true);
    expect(signupAllowed("intruso@x.com", l)).toBe(false);
  });
});

import { allocateProportional, formatCost, parseMicro, parseScaled, unitCostOf, valueOf } from "@/server/lib/cost";
describe("custo com 6 casas", () => {
  it("sachê: R$ 2.003,16 + frete R$ 129,87 ÷ 1.080 = R$ 1,975028", () => {
    const u = unitCostOf(200316n + 12987n, 1_080_000n);
    expect(u).toBe(1_975_028n);
    expect(formatCost(u, 3)).toBe("R$ 1,975");
  });
  it("filamento: rolo de 1 kg a R$ 119,90 = R$ 0,1199/g; 20 g valem R$ 2,40", () => {
    const u = unitCostOf(11990n, 1_000_000n);
    expect(u).toBe(119_900n);
    expect(valueOf(20_000n, u)).toBe(240n);
    expect(formatCost(u)).toBe("R$ 0,1199");
  });
  it("ficha: R$ 276,00 ÷ 200 = R$ 1,38", () => expect(unitCostOf(27600n, 200_000n)).toBe(1_380_000n));
  it("lê o preço da NF-e com 10 casas e arredonda para 6", () => {
    expect(parseMicro("119.9000000000")).toBe(119_900_000n);
    expect(parseScaled("0.1234565", 6)).toBe(123_456n);   // meio para o par
    expect(parseScaled("1,5", 3)).toBe(1500n);
  });
  it("rateio proporcional fecha no centavo", () => {
    const parts = allocateProportional(12987n, [200316n, 27600n, 1n]);
    expect(parts.reduce((a, b) => a + b, 0n)).toBe(12987n);
    expect(allocateProportional(100n, [1n, 1n, 1n])).toEqual([34n, 33n, 33n]);
    expect(allocateProportional(10n, [0n, 0n])).toEqual([5n, 5n]);
  });
});
