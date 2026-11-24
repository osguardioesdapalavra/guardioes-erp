import { describe, expect, it } from "vitest";
import { addDays, daysBetween } from "@/server/lib/dates";
import { pace } from "@/server/modules/insights/dashboard";

describe("ritmo da meta (lote de pré-venda)", () => {
  it("Lote Fundador: 200 pedidos de 25/10 a 30/11, conferido em 17/11", () => {
    const p = pace({ target: 200, done: 50, start: "2026-10-25", end: "2026-11-30", today: "2026-11-17" });
    expect(p).toMatchObject({ totalDays: 37, elapsed: 24, remaining: 13, expectedToday: 129.7, gap: -79.7, pacePct: 39,
      goalPct: 25, missing: 150, perDay: 11.5, forecast: 77, tomorrow: 136, status: "abaixo" });
  });
  it("antes de abrir, no ritmo e depois de fechar", () => {
    expect(pace({ target: 10, done: 0, start: "2026-12-01", end: "2026-12-10", today: "2026-11-30" }).status).toBe("nao_comecou");
    expect(pace({ target: 10, done: 5, start: "2026-12-01", end: "2026-12-10", today: "2026-12-05" })).toMatchObject({ expectedToday: 5, pacePct: 100, status: "no_ritmo" });
    const fim = pace({ target: 10, done: 12, start: "2026-12-01", end: "2026-12-10", today: "2026-12-20" });
    expect(fim).toMatchObject({ elapsed: 10, remaining: 0, missing: 0, perDay: null, status: "encerrado" });
  });
  it("datas de calendário atravessam mês e ano", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(daysBetween("2026-10-25", "2026-11-30")).toBe(36);
  });
});

