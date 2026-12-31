import { describe, expect, it } from "vitest";
import { giro, lateOnRhythm } from "@/server/modules/crm/crm";

describe("CRM: giro no balcão", () => {
  it("sem contagem ou com uma só: não estima giro", () => {
    expect(giro([], [], "2027-01-10").perWeek).toBeNull();
    const one = giro([{ day: "2027-01-01", left: 10 }], [{ day: "2027-01-05", packs: 30 }], "2027-01-10");
    expect([one.perWeek, one.onShelf]).toEqual([null, 40]);
  });
  it("duas contagens com entrega no meio: vendido = tinha + chegou − sobrou", () => {
    // tinha 12 em 01/01, chegaram 30 em 05/01, sobraram 14 em 15/01 → vendeu 28 em 14 dias = 14/semana
    const g = giro([{ day: "2027-01-01", left: 12 }, { day: "2027-01-15", left: 14 }], [{ day: "2027-01-05", packs: 30 }], "2027-01-15");
    expect(g.perWeek).toBe(14);
    expect(g.onShelf).toBe(14);
    expect(g.emptyOn).toBe("2027-01-22");   // 14 pacotinhos a 2/dia
  });
  it("estima o que sobra hoje e quando esvazia; contagem incoerente não inventa giro", () => {
    const g = giro([{ day: "2027-01-01", left: 15 }, { day: "2027-01-08", left: 8 }], [], "2027-01-11");
    expect([g.perWeek, g.onShelf, g.emptyOn]).toEqual([7, 5, "2027-01-16"]);
    expect(giro([{ day: "2027-01-01", left: 2 }, { day: "2027-01-08", left: 9 }], [], "2027-01-08").perWeek).toBeNull();
  });
});

describe("CRM: atrasou o próprio ritmo", () => {
  it("é relativo ao intervalo do ponto, com folga mínima", () => {
    expect(lateOnRhythm({ orders: 3, since: 26, gap: 15 })).toBe(true);     // passou de 1,5×15 e de 15+10
    expect(lateOnRhythm({ orders: 3, since: 25, gap: 15 })).toBe(false);
    expect(lateOnRhythm({ orders: 4, since: 80, gap: 60 })).toBe(false);    // igreja que compra a cada 60 dias
    expect(lateOnRhythm({ orders: 1, since: 90, gap: 30 })).toBe(false);    // sem ritmo ainda
  });
});
