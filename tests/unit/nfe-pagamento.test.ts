import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseFiscalXml, type NfeDoc } from "@/server/modules/purchasing/nfe";

const nfe = (f: string) => parseFiscalXml(readFileSync(`tests/fixtures/nfe/${f}`, "utf8")) as NfeDoc;

describe("NF-e · parcelas e forma de pagamento", () => {
  it("Packster: lê as duplicatas (3 adiantadas + 1 a prazo)", () => {
    const d = nfe("35261151904525000192550010000053061739943271-procNFe.xml");
    expect(d.installments.map((x) => [x.dueOn, x.amount])).toEqual([
      ["2026-11-05", 61826n], ["2026-11-05", 61826n], ["2026-11-05", 61826n], ["2026-12-03", 14838n]]);
    expect(d.installments.reduce((s, x) => s + x.amount, 0n)).toBe(d.total);
    expect(d.paymentHint).toBe("Outro · a prazo");
  });
  it("filamento no cartão à vista: sem duplicatas, sugere pago", () => {
    const d = nfe("42261022360915000221550010000024771610668485-nfe.xml");
    expect(d.installments).toEqual([]);
    expect(d.paymentHint).toBe("Cartão de crédito · à vista");
    expect(d.paidUpfront).toBe(true);
  });
});

