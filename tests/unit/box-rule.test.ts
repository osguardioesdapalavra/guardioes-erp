import { describe, expect, it } from "vitest";
import { boxOf, planBoxes } from "@/server/modules/production/box-rule";

describe("regra da caixa de 15", () => {
  it("padrão 9+4+2; a cada 6 Mítica; a cada 50 Reluzente (com Mítico); sempre 15", () => {
    expect(boxOf(1)).toMatchObject({ kind: "padrao", total: 15 });
    expect(boxOf(6)).toMatchObject({ kind: "mitica", total: 15 });
    expect(boxOf(6).items.find((i) => i.name === "Jesus")).toBeTruthy();
    expect(boxOf(50)).toMatchObject({ kind: "reluzente", total: 15 });   // 7 + 4 + 2 + Jesus + Reluzente
    expect(boxOf(150).kind).toBe("reluzente");   // múltiplo de 6 e de 50
    for (let n = 1; n <= 300; n++) {
      const b = boxOf(n);
      expect(b.items.every((i) => i.qty <= 2)).toBe(true);
      expect(b.items.filter((i) => ["Pedro", "Paulo", "Leão da Cova", "Baleia de Jonas"].includes(i.name)).length).toBe(4);
      expect(new Set(b.items.filter((i) => ["Noé", "Abraão", "Moisés", "Maria"].includes(i.name) && !i.shiny).map((i) => i.name)).size).toBe(2);
    }
  });
  it("as 13 primeiras caixas batem com o pedido de 07/12: 11 Padrão + 2 Míticas, 195 pacotes", () => {
    const p = planBoxes(1, 13);
    expect(p.kinds).toEqual({ padrao: 11, mitica: 2, reluzente: 0 });
    expect(p.packs).toBe(195);
    const t = Object.fromEntries(p.totals.map((x) => [x.name, x.qty]));
    expect(t.Jesus).toBe(2);
    expect(t.Pedro).toBe(13);
    expect(t["Noé"] + t["Abraão"] + t["Moisés"] + t.Maria).toBe(26);
    expect(Object.values(t).reduce((a, b) => a + b, 0)).toBe(195);
  });
  it("em 150 caixas os Comuns e os Raros ficam equilibrados", () => {
    const t = Object.fromEntries(planBoxes(1, 150).totals.map((x) => [x.name, x.qty]));
    const c = ["Davi", "Daniel", "Ester", "Salomão", "Sansão", "Jonas"].map((n) => t[n]);
    expect(Math.max(...c) - Math.min(...c)).toBeLessThanOrEqual(3);
    const r = ["Noé", "Abraão", "Moisés", "Maria"].map((n) => t[n]);
    expect(Math.max(...r) - Math.min(...r)).toBeLessThanOrEqual(2);
  });
});
