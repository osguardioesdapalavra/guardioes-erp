import { describe, expect, it } from "vitest";
import { envoyMessages, waLink } from "@/app/app/(org)/influenciadores/mensagens";

const base = { name: "Ana Ferreira", gender: "a", number: 3, coupon: "ANA10", discountPct: "10.00", commissionPct: "12.50", tracking: "AB123BR",
  month: { label: "novembro de 2026", orders: 4, packs: 9, released: "R$ 41,13" }, paid: null, content: null };

describe("mensagens do Embaixador", () => {
  it("convocação flexionada (a Embaixadora nº 03), com cupom, link do site, painel e #publi", () => {
    const [c] = envoyMessages(base, "https://osguardioesdapalavra.com.br/embaixador/#tok");
    expect(c.text).toContain("Olá, Ana! 👑");
    expect(c.text).toContain("para ser a *Embaixadora da Palavra nº 03*");
    expect(c.text).toContain("*Seu cupom de Embaixadora:* ANA10");
    expect(c.text).toContain("ganham 10% de desconto, e você recebe 12,5% de comissão");
    expect(c.text).toContain("https://osguardioesdapalavra.com.br/?cupom=ANA10#kits");
    expect(c.text).toContain("/embaixador/#tok");
    expect(c.text).toContain("*#publi*");
    expect(c.text).toContain("Seja muito bem-vinda à missão!");
  });
  it("masculino, sem link do painel e todos os modelos com as regras da missão", () => {
    const ms = envoyMessages({ ...base, name: "João", gender: "o", number: 12 }, "");
    expect(ms.map((m) => m.key)).toEqual(["convocacao", "arca", "primeira", "resumo", "pago", "conteudo", "pausa"]);
    expect(ms[0].text).toContain("o *Embaixador da Palavra nº 12*");
    expect(ms[0].text).toContain("muito bem-vindo");
    expect(ms[0].text).toContain("/embaixador/#COLE-O-LINK-DO-ADMIN");
    expect(ms.find((m) => m.key === "arca")!.text).toContain("Rastreio: AB123BR");
    expect(ms.find((m) => m.key === "resumo")!.text).toContain("*4 vendas*, *9 pacotinhos*");
    expect(ms.find((m) => m.key === "conteudo")!.text).toMatch(/fale com os pais.*não prometa um personagem.*#publi/);
    expect(ms.find((m) => m.key === "pausa")!.text).toContain("como Embaixador fica pausada e o cupom ANA10");
    for (const m of ms) expect(m.text).not.toMatch(/sorteio|influenciador|parceria/i);
  });
  it("wa.me com DDI do Brasil", () => {
    expect(waLink("(47) 98888-7777", "oi")).toBe("https://wa.me/5547988887777?text=oi");
    expect(waLink(null, "a b")).toBe("https://wa.me/?text=a%20b");
  });
});
