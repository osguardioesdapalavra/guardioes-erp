"use server";

import { revalidatePath } from "next/cache";
import { cancelEntry, createEntry, createTransfer, reopenEntry, saveAccount, settleEntries, updateEntry, updateEntryDue } from "@/server/modules/finance/finance";
import { counterpartyNames } from "@/server/modules/finance/counterparty";
import { createCardPurchase, payInvoice, saveCard } from "@/server/modules/finance/cards";
import { requireTenant } from "@/server/web/session";
import { str, toFormState, type FormState } from "@/server/web/form";

const actorOf = async () => { const t = await requireTenant(); return { userId: t.userId, orgId: t.orgId, ip: t.ip }; };
const done = (message: string): FormState => {
  revalidatePath("/app/financeiro", "layout"); revalidatePath("/app"); return { ok: true, message, at: Date.now() };
};

export async function createEntryAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const mode = str(f, "mode");                 // unica | parcelada | mensal
    const times = str(f, "times") || "1";
    const rows = await createEntry(await actorOf(), {
      direction: str(f, "direction") as "receber" | "pagar", description: str(f, "description"), category: str(f, "category"),
      counterparty: str(f, "counterparty"), counterpartyNew: str(f, "counterpartyNew") === "on", amount: str(f, "amount"), dueOn: str(f, "dueOn"),
      repeatMonths: mode === "mensal" ? times : str(f, "repeatMonths") || "1", installments: mode === "parcelada" ? times : "1",
      settleNow: str(f, "settleNow") === "on", accountId: str(f, "accountId"),
      paymentMethod: str(f, "paymentMethod") as never, paymentDetail: str(f, "paymentDetail"), notes: str(f, "notes"),
    } as never);
    return done(rows.length > 1 ? `${rows.length} lançamentos criados (um por mês).` : "Lançamento criado.");
  } catch (e) { return toFormState(e); }
}

export async function updateEntryAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    await updateEntry(await actorOf(), str(f, "id"), {
      description: str(f, "description"), category: str(f, "category"), counterparty: str(f, "counterparty"), counterpartyNew: str(f, "counterpartyNew") === "on", amount: str(f, "amount"),
      dueOn: str(f, "dueOn"), notes: str(f, "notes"), settledOn: str(f, "settledOn"), accountId: str(f, "accountId"),
      paymentMethod: str(f, "paymentMethod") as never, paymentDetail: str(f, "paymentDetail"),
    });
    return done("Lançamento salvo.");
  } catch (e) { return toFormState(e); }
}

export async function transferAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    await createTransfer(await actorOf(), { fromId: str(f, "fromId"), toId: str(f, "toId"), amount: str(f, "amount"), on: str(f, "on"), notes: str(f, "notes") });
    return done("Transferência registrada.");
  } catch (e) { return toFormState(e); }
}

/** Baixa em lote: os checkboxes "ids" vêm da tabela; com um só, aceita o valor que de fato entrou. */
export async function settleAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const ids = f.getAll("ids").filter((v): v is string => typeof v === "string");
    const n = await settleEntries(await actorOf(), { ids, settledOn: str(f, "settledOn"), accountId: str(f, "accountId"), received: str(f, "received") || undefined,
      paymentMethod: str(f, "paymentMethod") as never });
    return done(n > 1 ? `${n} lançamentos baixados.` : "Baixa feita.");
  } catch (e) { return toFormState(e); }
}

/** Janela "Pagar"/"Receber" de uma linha: data, valor, forma de pagamento, conta e detalhe. */
export async function settleOneAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    await settleEntries(await actorOf(), {
      ids: [str(f, "id")], settledOn: str(f, "settledOn"), accountId: str(f, "accountId"), received: str(f, "received") || undefined,
      paymentMethod: str(f, "paymentMethod") as never, paymentDetail: str(f, "paymentDetail"),
    });
    return done(str(f, "direction") === "pagar" ? "Pagamento registrado." : "Recebimento registrado.");
  } catch (e) { return toFormState(e); }
}

/** Tabela de em aberto: um só formulário. Botão "Baixar" usa os marcados; os botões da linha mandam op=due:<id> / cancel:<id>. */
export async function openTableAction(s: FormState, f: FormData): Promise<FormState> {
  const op = str(f, "op");
  if (op === "settle" || !op) return settleAction(s, f);
  const [kind, id] = op.split(":");
  try {
    const a = await actorOf();
    if (kind === "due") { await updateEntryDue(a, id, str(f, `due_${id}`)); return done("Vencimento alterado."); }
    if (kind === "cancel") { await cancelEntry(a, id); return done("Lançamento cancelado."); }
    return { error: "Operação desconhecida.", at: Date.now() };
  } catch (e) { return toFormState(e); }
}

export async function entryOpAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const a = await actorOf();
    const id = str(f, "id");
    const op = str(f, "op");
    if (op === "reopen") { await reopenEntry(a, id); return done("Baixa desfeita: voltou para em aberto."); }
    if (op === "cancel") { await cancelEntry(a, id); return done("Lançamento cancelado."); }
    if (op === "due") { await updateEntryDue(a, id, str(f, "dueOn")); return done("Vencimento alterado."); }
    return { error: "Operação desconhecida.", at: Date.now() };
  } catch (e) { return toFormState(e); }
}

export async function saveAccountAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    await saveAccount(await actorOf(), str(f, "id") || null, {
      name: str(f, "name"), kind: str(f, "kind") as "banco", openingBalance: str(f, "openingBalance"), openingOn: str(f, "openingOn"),
    });
    return done("Conta salva.");
  } catch (e) { return toFormState(e); }
}

/** Nomes para sugerir no campo Fornecedor/Cliente enquanto digita. */
export async function counterpartyNamesAction(direction: "pagar" | "receber"): Promise<string[]> {
  try { return await counterpartyNames(await actorOf(), direction === "receber" ? "receber" : "pagar"); } catch { return []; }
}

// ---------------------------------------------------------------- cartão de crédito

export async function saveCardAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const id = str(f, "id") || null;
    await saveCard(await actorOf(), id, {
      name: str(f, "name"), limit: str(f, "limit"), owner: str(f, "owner") as "empresa", brand: str(f, "brand") as never,
      payAccountId: str(f, "payAccountId"), closingDay: str(f, "closingDay"), dueDay: str(f, "dueDay"),
    });
    return done(id ? "Cartão salvo." : "Cartão cadastrado.");
  } catch (e) { return toFormState(e); }
}

export async function cardPurchaseAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const kind = str(f, "kind") === "estorno" ? "estorno" : "compra";
    const rows = await createCardPurchase(await actorOf(), {
      cardId: str(f, "cardId"), kind, description: str(f, "description"), category: str(f, "category") || (kind === "estorno" ? "Estornos no cartão" : ""),
      counterparty: str(f, "counterparty"), counterpartyNew: str(f, "counterpartyNew") === "on", amount: str(f, "amount"),
      purchasedOn: str(f, "purchasedOn"), installments: str(f, "installments") || "1", notes: str(f, "notes"),
    });
    return done(kind === "estorno" ? "Estorno lançado na fatura." : rows.length > 1 ? `Compra lançada em ${rows.length} faturas.` : "Compra lançada na fatura.");
  } catch (e) { return toFormState(e); }
}

export async function payInvoiceAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    await payInvoice(await actorOf(), { cardId: str(f, "cardId"), dueOn: str(f, "dueOn"), fromId: str(f, "fromId"), amount: str(f, "amount"), on: str(f, "on") });
    return done("Pagamento da fatura registrado.");
  } catch (e) { return toFormState(e); }
}
