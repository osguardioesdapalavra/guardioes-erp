import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { listItems } from "@/server/modules/catalog/catalog";
import { seedColecaoOrigem } from "@/server/modules/catalog/seed-origem";
import { asaasBoard, linkAsaasPayment, syncAsaas, type AsaasPayment } from "@/server/modules/finance/asaas";
import { financeOverview } from "@/server/modules/finance/finance";
import { getCompany, listCompanies } from "@/server/modules/organizations/organizations";
import { createOrder, getOrder } from "@/server/modules/sales/orders";
import { todayIn } from "@/server/lib/dates";
import { makeOrg, resetDb } from "../helpers";

beforeEach(resetDb);
afterEach(() => { delete process.env.ASAAS_API_KEY; delete process.env.ASAAS_WEBHOOK_TOKEN; });
const today = todayIn("America/Sao_Paulo");

/** Asaas de mentira: guarda os métodos chamados para provar que o ERP só faz GET. */
function fakeAsaas(payments: AsaasPayment[], balance = 0, statement: unknown[] = []) {
  const calls: { method: string; url: string; key: string }[] = [];
  const customers: Record<string, { id: string; name: string; cpfCnpj: string }> = {
    cus_1: { id: "cus_1", name: "Livraria Shalom", cpfCnpj: "11.222.333/0001-81" },
    cus_2: { id: "cus_2", name: "Fulano Sem Pedido", cpfCnpj: "111.222.333-44" },
  };
  const f = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ method: init?.method ?? "GET", url, key: String((init?.headers as Record<string, string>)?.access_token ?? "") });
    const path = url.replace("https://api.asaas.com/v3", "");
    const body = path.startsWith("/payments") ? { data: payments, hasMore: false }
      : path.startsWith("/financialTransactions") ? { data: statement, hasMore: false }
      : path.startsWith("/customers/") ? customers[path.split("/")[2]] : path === "/finance/balance" ? { balance } : null;
    return new Response(JSON.stringify(body), { status: body ? 200 : 404, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { f, calls };
}

async function setup() {
  const o = await makeOrg("Guardiões");
  await seedColecaoOrigem(o.actor);
  const [company] = await listCompanies(o.actor);
  const { units } = await getCompany(o.actor, company.id);
  const kit = (await listItems(o.actor)).find((r) => r.item.sku === "KIT-1")!.item.id;
  const order = (await createOrder(o.actor, { customerName: "Livraria Shalom", customerDoc: "11222333000181", kind: "pronta_entrega", channel: "manual",
    unitId: units[0].id, alreadyDelivered: true, lines: [{ itemId: kit, qty: 2 }], paymentDueOn: today } as never))!;
  return { ...o, order };
}

describe("Asaas (só leitura)", () => {
  it("sem chave não faz nada; com chave liga o boleto ao pedido, dá baixa quando recebe e só usa GET", async () => {
    const { actor, order } = await setup();
    await expect(syncAsaas(actor, fakeAsaas([]).f)).rejects.toThrow(/ASAAS_API_KEY/);
    process.env.ASAAS_API_KEY = "$aact_teste_chave_somente_leitura_123";

    const boleto: AsaasPayment = { id: "pay_1", customer: "cus_1", value: 99.8, netValue: 98.81, status: "PENDING", billingType: "BOLETO", dueDate: today,
      invoiceUrl: "https://www.asaas.com/i/pay_1" };
    const solto: AsaasPayment = { id: "pay_2", customer: "cus_2", value: 30, netValue: 29.01, status: "PENDING", billingType: "PIX", dueDate: today };
    let fake = fakeAsaas([boleto, solto], 120.5);
    expect(await syncAsaas(actor, fake.f)).toEqual({ payments: 2, settled: 0, fees: 0 });
    expect(fake.calls.every((c) => c.method === "GET" && c.url.startsWith("https://api.asaas.com/v3/"))).toBe(true);
    expect(fake.calls[0].key).toBe(process.env.ASAAS_API_KEY);

    let b = await asaasBoard(actor);
    expect(b.open).toHaveLength(2);
    expect(b.open.find((r) => r.asaas_id === "pay_1")).toMatchObject({ order_id: order.id, link_kind: "auto", customer_name: "Livraria Shalom" });
    expect(b.unlinked.map((r) => r.asaas_id)).toEqual(["pay_2"]);
    expect(b.asaasBalance).toBe(12050n);
    expect(b.totals.open).toBe(12980n);

    // o cliente pagou: baixa sozinha na conta Asaas, com a tarifa separada, e o pedido fica pago.
    // No extrato: o recebimento, a tarifa dele (já no líquido: não entra de novo), 2 taxas de nota do Base (entram) e um saque (conferir)
    const extrato = [
      { id: "ft_1", type: "PAYMENT_RECEIVED", value: 99.8, date: today, paymentId: "pay_1", description: "Cobrança recebida" },
      { id: "ft_2", type: "PAYMENT_FEE", value: -0.99, date: today, paymentId: "pay_1", description: "Taxa do boleto" },
      { id: "ft_3", type: "INVOICE_FEE", value: -0.49, date: today, description: "Taxa de emissão da nota fiscal de produto emitida via Base ERP nr. 5" },
      { id: "ft_4", type: "INVOICE_FEE", value: -0.49, date: today, description: "Taxa de emissão da nota fiscal de produto emitida via Base ERP nr. 6" },
      { id: "ft_5", type: "TRANSFER", value: -50, date: today, description: "Transferência para conta bancária" },
    ];
    fake = fakeAsaas([{ ...boleto, status: "RECEIVED", paymentDate: today }, solto], 120.5, extrato);
    const r2 = await syncAsaas(actor, fake.f);
    expect(r2).toMatchObject({ settled: 1, fees: 2 });
    const liq = await financeOverview(actor, { view: "liquidados" });
    const e = liq.entries.find((x) => x.e.orderId === order.id)!;
    expect(e.e).toMatchObject({ status: "liquidado", settledOn: today, amount: "99.80", fee: "0.99", paymentMethod: "Boleto" });
    expect(e.account).toBe("Asaas");
    expect((await getOrder(actor, order.id)).order.paidAt).not.toBeNull();
    b = await asaasBoard(actor);
    expect(b.received).toHaveLength(1);
    expect(b.erpBalance).toBe(9881n - 98n);            // líquido do boleto − 2 taxas de nota
    expect(b.feesMonth).toEqual({ total: 98n, count: 2 });
    expect(b.toCheck.map((t) => t.type)).toEqual(["TRANSFER"]);
    // repetir não dá baixa nem lança tarifa de novo
    expect(await syncAsaas(actor, fake.f)).toMatchObject({ settled: 0, fees: 0 });
    // já baixada pelo Asaas não desliga
    await expect(linkAsaasPayment(actor, { paymentId: b.received[0].id, entryId: "" })).rejects.toThrow(/já deu baixa/);
  });

  it("webhook: token errado é recusado; trava de saque recusa sempre", async () => {
    process.env.ASAAS_WEBHOOK_TOKEN = "x".repeat(40);
    const hook = await import("@/app/api/integracoes/asaas/route");
    const bad = await hook.POST(new Request("http://x/api/integracoes/asaas", { method: "POST", headers: { "asaas-access-token": "errado" }, body: "{}" }));
    expect(bad.status).toBe(401);
    const saque = await import("@/app/api/integracoes/asaas/saque/route");
    const r = await saque.POST(new Request("http://x/api/integracoes/asaas/saque", { method: "POST",
      body: JSON.stringify({ type: "TRANSFER", transfer: { value: 5000 } }) }));
    expect(await r.json()).toMatchObject({ status: "REFUSED" });
  });
});
