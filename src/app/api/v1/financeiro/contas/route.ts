import { billsBoard } from "@/server/modules/finance/bills";
import { apiActor, apiError } from "@/server/web/api";

const brl = (c: bigint) => (Number(c) / 100).toFixed(2).replace(".", ",");
const cell = (v: string | null | undefined) => { const s = (v ?? "").replace(/\r?\n/g, " "); return /[;"]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const dmy = (d: string | null) => (d ? d.split("-").reverse().join("/") : "");

/** Planilha (CSV para Excel) das Contas a pagar/receber no período filtrado. */
export async function GET(req: Request) {
  try {
    const u = new URL(req.url);
    const dir = u.searchParams.get("dir") === "receber" ? "receber" : "pagar";
    const g = (k: string) => u.searchParams.get(k) ?? undefined;
    const b = await billsBoard(await apiActor(req), dir, { preset: g("p"), from: g("de"), to: g("ate"), q: g("q"), category: g("cat"),
      accountId: /^[0-9a-f-]{36}$/.test(g("conta") ?? "") ? g("conta") : undefined, paid: g("pagos") === "1" });
    const lines = [["Situação", "Vencimento", "Pago/recebido em", "Descrição", "Categoria", dir === "pagar" ? "Fornecedor" : "Cliente", "Conta", "Pedido", "Valor (R$)"].join(";")];
    const row = (sit: string, r: (typeof b.late)[number]) => lines.push([sit, dmy(r.due_on), dmy(r.settled_on), r.description, r.category, r.counterparty, r.account_name,
      r.order_number ? `P${String(r.order_number).padStart(5, "0")}` : "", brl(r.value)].map(cell).join(";"));
    const inv = (sit: string, i: (typeof b.invLate)[number]) => lines.push([sit, dmy(i.dueOn), "", `Fatura do cartão ${i.cardName}`, "Fatura de cartão", "", i.cardName, "", brl(i.open)].map(cell).join(";"));
    b.invLate.forEach((i) => inv("Vencido", i)); b.late.forEach((r) => row("Vencido", r));
    b.invUp.forEach((i) => inv("A vencer", i)); b.upcoming.forEach((r) => row("A vencer", r));
    b.paid.forEach((r) => row(dir === "pagar" ? "Pago" : "Recebido", r));
    const name = `contas-a-${dir}-${b.from}-a-${b.to}.csv`;
    return new Response(`\uFEFF${lines.join("\r\n")}\r\n`, { headers: { "content-type": "text/csv; charset=utf-8", "cache-control": "private, no-store",
      "content-disposition": `attachment; filename="${name}"`, "x-content-type-options": "nosniff" } });
  } catch (e) { return apiError(e); }
}
