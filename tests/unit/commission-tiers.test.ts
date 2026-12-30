import { describe, expect, it } from "vitest";
import { commissionOf, hasCommission, orderPct } from "@/server/modules/commercial/commercial";

const s = { commissionPct: "10.00", commissionTiers: [{ fromPacks: 105, pct: "12.00" }, { fromPacks: 210, pct: "15.00" }] };

describe("comissão por faixa", () => {
  it("usa o % padrão abaixo da faixa e a maior faixa alcançada acima", () => {
    expect(orderPct(s, 60)).toBe("10.00");
    expect(orderPct(s, 104)).toBe("10.00");
    expect(orderPct(s, 105)).toBe("12.00");
    expect(orderPct(s, 300)).toBe("15.00");
    expect(orderPct({ commissionPct: "10.00", commissionTiers: null }, 500)).toBe("10.00");
  });
  it("calcula pedido a pedido e devolve o % efetivo", () => {
    // 60 a R$ 23,90 = 1434,00 → 143,40 ; 105 a R$ 19,90 = 2089,50 → 250,74
    const r = commissionOf(s, [{ net: 143400n, packs: 60 }, { net: 208950n, packs: 105 }]);
    expect(r.base).toBe(352350n);
    expect(r.amount).toBe(14340n + 25074n);
    expect(r.pct).toBe("11.19");
    expect(commissionOf(s, []).pct).toBe("10.00");
  });
  it("vendedor só com faixa também tem comissão", () => {
    expect(hasCommission({ commissionPct: "0", commissionTiers: [{ fromPacks: 105, pct: "5" }] })).toBe(true);
    expect(hasCommission({ commissionPct: "0", commissionTiers: [] })).toBe(false);
  });
});
