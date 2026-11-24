import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DocError, gramsPerUnitFromText, parseFiscalXml, type CteDoc, type NfeDoc } from "@/server/modules/purchasing/nfe";

const fx = (n: string) => readFileSync(`tests/fixtures/nfe/${n}`, "utf8");

describe("leitura de NF-e e CT-e (notas reais, dados do comprador mascarados)", () => {
  it("Packster: sachês com IPI, que entra como custo (outras despesas)", () => {
    const d = parseFiscalXml(fx("35261151904525000192550010000053061739943271-procNFe.xml")) as NfeDoc;
    expect(d.kind).toBe("nfe");
    expect(d.accessKey).toBe("35261151904525000192550010000053061739943271");
    expect(d.supplier).toEqual({ doc: "51904525000192", name: "PACKSTER LTDA" });
    expect(d.number).toBe("5306");
    expect(d.issuedOn).toBe("2026-11-05");
    expect(d.products).toBe(182520n);
    expect(d.other).toBe(17796n);         // IPI
    expect(d.total).toBe(200316n);
    expect(d.lines).toHaveLength(1);
    expect(d.lines[0]).toMatchObject({ supplierCode: "06B06A12", qty: "1080.0000", unitPrice: "1.69", lineTotal: 182520n, other: 17796n, purchaseUnit: "UN" });
  });

  it("Filamentos: 10 rolos de 1 kg, sem frete, total igual à soma", () => {
    const d = parseFiscalXml(fx("42261022360915000221550010000024771610668485-nfe.xml")) as NfeDoc;
    expect(d.lines).toHaveLength(10);
    expect(d.total).toBe(128290n);
    expect(d.other).toBe(0n);
    expect(d.lines.reduce((a, l) => a + l.lineTotal, 0n)).toBe(d.products);
    expect(gramsPerUnitFromText(d.lines[0].description)).toBe(1000);
  });

  it("nota com peça de reposição (hotend) junto com filamento", () => {
    const d = parseFiscalXml(fx("42260922360915000221550010000022181710338299-nfe.xml")) as NfeDoc;
    const hot = d.lines.find((l) => l.description.startsWith("Hotend"))!;
    expect(hot).toMatchObject({ ncm: "84859000", lineTotal: 22000n });
    expect(gramsPerUnitFromText(hot.description)).toBeNull();
  });

  it("CT-e da Rodonaves: frete de R$ 129,87 apontando para a nota da Packster", () => {
    const c = parseFiscalXml(fx("35261144914992001371570010171306481171306488.xml")) as CteDoc;
    expect(c.kind).toBe("cte");
    expect(c.value).toBe(12987n);
    expect(c.carrier.name).toMatch(/RODONAVES/);
    expect(c.nfeKeys).toEqual(["35261151904525000192550010000053061739943271"]);
  });

  it("recusa o que não é nota e XML com entidades", () => {
    expect(() => parseFiscalXml("<html></html>")).toThrow(DocError);
    expect(() => parseFiscalXml('<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "b">]><x>&a;</x>')).toThrow(DocError);
  });
});

