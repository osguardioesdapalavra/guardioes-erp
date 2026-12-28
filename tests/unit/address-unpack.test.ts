import { describe, expect, it } from "vitest";
import { unpackAddress } from "@/server/modules/sales/labels";

describe("endereço do Mercado Livre todo na rua", () => {
  it("separa rua, número, complemento (sem a referência), bairro, cidade e UF", () => {
    expect(unpackAddress({ uf: "SC", cep: "", logradouro: "Rua João Picolli 264 / Sala2, loja smoothie Referencia: Por favor ligar antes - CEP 89251590 - Centro, Jaraguá do Sul, Santa Catarina" }))
      .toEqual({ logradouro: "Rua João Picolli", numero: "264", complemento: "Sala2, loja smoothie", bairro: "Centro", cidade: "Jaraguá do Sul", uf: "SC", cep: "89251590" });
    expect(unpackAddress({ logradouro: "Rua Irmã Dulce 125 / CEP 13179272 - Jardim Barcelona (Nova Veneza), Sumaré, São Paulo" }))
      .toMatchObject({ logradouro: "Rua Irmã Dulce", numero: "125", bairro: "Jardim Barcelona (Nova Veneza)", cidade: "Sumaré", uf: "SP", cep: "13179272" });
  });
  it("endereço já separado fica como está", () => {
    const a = { logradouro: "Rua A", numero: "10", bairro: "Centro", cidade: "X", uf: "SC", cep: "89000000" };
    expect(unpackAddress(a)).toBe(a);
  });
});
