import { describe, expect, it } from "vitest";
import { bestMatch, shortName } from "@/server/modules/purchasing/match";

const cat = [
  { id: "a", sku: "A", name: "PLA Boutique Dynalabs Areia" },
  { id: "m", sku: "M", name: "Bambu Lab PLA Lite Marrom Cacau" },
  { id: "d", sku: "D", name: "PLA DynaLabs Marrom" },
  { id: "p", sku: "P", name: "PLA 3N3 Preto" },
  { id: "s", sku: "S", name: "Sachê 3 soldas 100 × 150 mm", gtin: "7891234567895" },
];

describe("reconhecer item da nota (marca, linha e cor exatas)", () => {
  it("nome do item novo mantém marca, linha e cor na ordem da nota", () => {
    expect(shortName("Filamento PLA Boutique Dynalabs Areia 1.75mm 1Kg")).toBe("PLA Boutique Dynalabs Areia");
    expect(shortName("Filamento Bambu Lab PLA Lite Bege Matte com Carretel Reutilizavel 1Kg 1,75mm")).toBe("Bambu Lab PLA Lite Bege Matte");
    expect(shortName("Filamento PLA 3N3 Vermelho 1.75mm 1Kg.")).toBe("PLA 3N3 Vermelho");
    expect(shortName("Filamento Pla Granito 1,75mm 1kg Adequado P/ Impressoras 3d")).toBe("PLA Granito");
    expect(shortName("Filamento PLA DynaLabs 1.75mm 1Kg Skin 162")).toBe("PLA DynaLabs Skin 162");   // código da cor fica
  });
  it("mesmo produto de outro fornecedor (escrita diferente) liga sozinho", () => {
    expect(bestMatch({ description: "FILAMENTO PLA BOUTIQUE DYNALABS AREIA 1,75 MM 1 KG" }, cat)).toMatchObject({ item: { id: "a" }, sure: true });
    expect(bestMatch({ description: "Filamento Bambu Lab PLA Lite Marrom Cacau 1Kg 1,75mm" }, cat)).toMatchObject({ item: { id: "m" } });
    expect(bestMatch({ description: "Filamento PLA 3N3 Preto 1.75mm 1Kg." }, cat)).toMatchObject({ item: { id: "p" } });
  });
  it("tom ou marca diferente nunca liga", () => {
    expect(bestMatch({ description: "Filamento PLA 1kg 1,75mm Multfila Marrom" }, cat)).toBeNull();          // marca diferente
    expect(bestMatch({ description: "Filamento PLA DynaLabs 1.75mm 1Kg Marrom Escuro" }, cat)).toBeNull();   // tom diferente
    expect(bestMatch({ description: "Filamento Bambu Lab PLA Lite Marrom 1Kg" }, cat)).toBeNull();           // "Marrom" ≠ "Marrom Cacau"
    expect(bestMatch({ description: "Filamento PETG 3N3 Preto 1.75mm 1Kg" }, cat)).toBeNull();               // material diferente
  });
  it("código de barras manda", () => {
    expect(bestMatch({ description: "Sache chapeu mexicano", gtin: "7891234567895" }, cat)).toMatchObject({ item: { id: "s" }, by: "gtin" });
  });
});

