import { describe, expect, it } from "vitest";
import { suggestNextTrays } from "@/server/modules/production/plan";

const fig = (id: string, free: number, inOp = 0, hasProfile = true) => ({ id, name: `Guardião · ${id}`, free, inOp, hasProfile });

describe("sugestão da próxima bandeja", () => {
  it("pedido pago primeiro; depois o menor estoque (contando OP e máquina); sem ficha fica fora", () => {
    const plan = {
      figureStock: [fig("maria", 11), fig("pedro", 0), fig("noe", 0, 0, false), fig("ester", 4), fig("leao", 5), fig("daniel", 0, 14)],
      print: [{ id: "ester", qty: 6, covered: 0 }],
    };
    const s = suggestNextTrays(plan, new Map(), 3);
    expect(s.map((x) => x.id)).toEqual(["ester", "pedro", "leao"]);
    expect(s[0].why).toBe("pedidos precisam de 6");
    // pedro já na máquina com 15: sai do topo
    expect(suggestNextTrays(plan, new Map([["pedro", 15]]), 3).map((x) => x.id)).toEqual(["ester", "leao", "maria"]);
  });
});
