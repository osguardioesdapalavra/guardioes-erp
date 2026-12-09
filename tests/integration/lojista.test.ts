/** Tipo de cliente: Lojista × Consumidor final (09/12/2026). */
import { beforeEach, describe, expect, it } from "vitest";
import { createCustomer, listCustomers, updateCustomer } from "@/server/modules/customers/customers";
import { adminSql, makeOrg, resetDb } from "../helpers";

beforeEach(resetDb);

describe("lojista × consumidor final", () => {
  it("marca na mão, liga sozinho com consignado/portal e não desmarca quando outra tela salva o cliente", async () => {
    const o = await makeOrg("Guardiões");
    const loja = (await createCustomer(o.actor, { person: "pj", name: "COLOR BRINQUEDOS LTDA", doc: "78253671000151", reseller: true }))!;
    const ana = (await createCustomer(o.actor, { person: "pf", name: "Ana Souza" }))!;
    const ponto = (await createCustomer(o.actor, { person: "pf", name: "Banca da Maria", defaultModality: "consignacao" }))!;
    const ids = async (reseller: boolean) => (await listCustomers(o.actor, { reseller })).map((r) => r.c.name).sort();
    expect(await ids(true)).toEqual(["Banca da Maria", "COLOR BRINQUEDOS LTDA"]);
    expect(await ids(false)).toEqual(["Ana Souza"]);
    // salvar sem informar o tipo não muda
    await updateCustomer(o.actor, loja.id, { person: "pj", name: "COLOR BRINQUEDOS LTDA", doc: "78253671000151" });
    expect((await adminSql()`select reseller from erp.customers where id = ${loja.id}`)[0].reseller).toBe(true);
    // ligar o portal vira lojista
    await adminSql()`update erp.customers set portal_enabled = true where id = ${ana.id}`;
    expect((await adminSql()`select reseller from erp.customers where id = ${ana.id}`)[0].reseller).toBe(true);
    // desmarcar na mão (empresa consumidora final)
    await updateCustomer(o.actor, loja.id, { person: "pj", name: "COLOR BRINQUEDOS LTDA", doc: "78253671000151", reseller: false });
    expect((await adminSql()`select reseller from erp.customers where id = ${loja.id}`)[0].reseller).toBe(false);
    expect(ponto.id).toBeTruthy();
  });
});
