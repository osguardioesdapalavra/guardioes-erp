/** Carteira de lojistas: nível A/B/C, próxima compra e situação (Plano Comercial 2027). */
import { describe, expect, it } from "vitest";
import { assess, carteiraMessage } from "@/server/modules/commercial/carteira";

const today = "2027-03-31";

describe("carteira · assess", () => {
  it("nunca comprou", () => {
    expect(assess([], today)).toMatchObject({ situation: "nunca", level: null, active: false, orders: 0 });
  });
  it("lojista A que compra a cada 30 dias e está perto da recompra", () => {
    const a = assess([{ day: "2027-01-05", packs: 30 }, { day: "2027-02-04", packs: 30 }, { day: "2027-03-06", packs: 30 }], today);
    expect(a).toMatchObject({ level: "A", gap: 30, nextOn: "2027-04-05", situation: "recomprar", active: true, orders: 3, perMonth: 30 });
  });
  it("lojista B em dia; novo que começou há pouco divide pelos meses desde a 1ª compra", () => {
    expect(assess([{ day: "2027-01-10", packs: 15 }, { day: "2027-02-10", packs: 15 }, { day: "2027-03-20", packs: 15 }], today))
      .toMatchObject({ level: "B", situation: "em_dia" });
    // 1º pedido de 30 há 10 dias: 30 pacotes em 1 mês → A, próxima em 30 dias
    expect(assess([{ day: "2027-03-21", packs: 30 }], today)).toMatchObject({ level: "A", perMonth: 30, nextOn: "2027-04-20", situation: "em_dia" });
  });
  it("em risco aos 45 dias, parou depois de 60, consignado nunca é perdido", () => {
    expect(assess([{ day: "2027-02-14", packs: 15 }], today)).toMatchObject({ situation: "risco", active: true, level: "C" });
    expect(assess([{ day: "2027-01-20", packs: 30 }], today)).toMatchObject({ situation: "perdido", active: false });
    expect(assess([{ day: "2027-01-20", packs: 30 }], today, 12)).toMatchObject({ situation: "consignado", active: true });
  });
  it("mensagem com o primeiro nome e a loja", () => {
    expect(carteiraMessage("recomprar", "ANA PAULA", "Color Brinquedos")).toContain("Oi, Ana! Aqui é o Daniel");
    expect(carteiraMessage("nunca", null, "Livraria Shalom")).toContain("Livraria Shalom está cadastrada");
  });
});
