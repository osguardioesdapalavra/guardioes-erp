import { describe, expect, it } from "vitest";
import { periodRange } from "@/server/lib/dates";

describe("períodos do painel", () => {
  it("hoje, ontem, semana desde segunda, mês desde o dia 1, 90 dias", () => {
    const sex = "2026-12-04";   // sexta-feira
    expect(periodRange("hoje", sex)).toMatchObject({ start: sex, end: sex, days: 1 });
    expect(periodRange("ontem", sex)).toMatchObject({ start: "2026-12-03", end: "2026-12-03", days: 1 });
    expect(periodRange("semana", sex)).toMatchObject({ start: "2026-11-30", end: sex, days: 5 });
    expect(periodRange("semana", "2026-11-30")).toMatchObject({ start: "2026-11-30", days: 1 });   // segunda
    expect(periodRange("semana", "2026-12-06")).toMatchObject({ start: "2026-11-30", days: 7 });   // domingo
    expect(periodRange("mes", sex)).toMatchObject({ start: "2026-12-01", days: 4 });
    expect(periodRange("90d", sex)).toMatchObject({ start: "2026-09-06", days: 90 });
  });
});
