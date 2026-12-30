"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  cancelPurchase, createItemsFromLines, createPurchase, createSupplier, discardPurchase, importFiscalDocs, mapPurchaseLines,
  postPurchase, splitInstallments, updateSupplier, type ImportReport, type PurchaseInput,
} from "@/server/modules/purchasing/purchasing";
import { DomainError } from "@/server/lib/errors";
import { requireTenant } from "@/server/web/session";
import { str, toFormState, type FormState } from "@/server/web/form";

const actorOf = async () => {
  const t = await requireTenant();
  return { userId: t.userId, orgId: t.orgId, ip: t.ip };
};

export type ImportState = (NonNullable<FormState> & { report?: ImportReport }) | undefined;

export async function importXmlAction(_: ImportState, f: FormData): Promise<ImportState> {
  try {
    const files = f.getAll("files").filter((x): x is File => typeof x === "object" && "text" in x && x.size > 0);
    if (!files.length) throw new DomainError("validation", "Escolha os arquivos XML (NF-e e, se tiver, o CT-e do frete).");
    if (files.some((x) => x.size > 2_000_000)) throw new DomainError("validation", "Cada arquivo pode ter até 2 MB.");
    const report = await importFiscalDocs(await actorOf(), {
      unitId: str(f, "unitId"), files: await Promise.all(files.map(async (x) => ({ name: x.name, content: await x.text() }))),
    });
    revalidatePath("/app/compras");
    if (report.created.length === 1 && !report.problems.length) redirect(`/app/compras/${report.created[0].id}`);
    return { ok: report.created.length > 0 || report.freight.length > 0, at: Date.now(), report,
      message: report.created.length ? "Notas importadas como rascunho: confira e lance." : undefined,
      error: !report.created.length && !report.freight.length ? "Nada foi importado." : undefined };
  } catch (e) { return toFormState(e); }
}

function purchaseFields(f: FormData): PurchaseInput {
  const ids = f.getAll("lineItem").map(String), descs = f.getAll("lineDesc").map(String), qtys = f.getAll("lineQty").map(String),
    prices = f.getAll("linePrice").map(String), kinds = f.getAll("lineTreatment").map(String), factors = f.getAll("lineFactor").map(String);
  const lines = ids.map((itemId, i) => ({ itemId: itemId || null, description: descs[i] ?? "", qty: qtys[i] ?? "", unitPrice: prices[i] ?? "",
    factor: factors[i] || "1", purchaseUnit: factors[i] && factors[i] !== "1" ? "RL" : null,
    treatment: (kinds[i] === "despesa" || kinds[i] === "equipamento" ? kinds[i] : "estoque") as "estoque" | "despesa" | "equipamento" }))
    .filter((l) => l.itemId || l.description.trim() || l.qty.trim());
  return {
    supplierId: str(f, "supplierId"), unitId: str(f, "unitId"), number: str(f, "number"), series: str(f, "series"),
    issuedOn: str(f, "issuedOn"), freight: str(f, "freight"), insurance: str(f, "insurance"), otherCosts: str(f, "otherCosts"),
    discount: str(f, "discount"), notes: str(f, "notes"), lines,
  };
}

export async function createPurchaseAction(_: FormState, f: FormData): Promise<FormState> {
  let id: string;
  try {
    const actor = await actorOf();
    const fields = purchaseFields(f);
    if (!fields.supplierId && str(f, "newSupplier").trim()) {
      fields.supplierId = (await createSupplier(actor, { name: str(f, "newSupplier") }))!.id;
    }
    id = (await createPurchase(actor, fields))!.id;
  } catch (e) { return toFormState(e); }
  redirect(`/app/compras/${id}`);
}

export async function mapLinesAction(_: FormState, f: FormData): Promise<FormState> {
  const id = str(f, "id");
  try {
    const nos = f.getAll("lineNo").map(Number), items = f.getAll("lineItem").map(String), factors = f.getAll("lineFactor").map(String),
      kinds = f.getAll("lineTreatment").map(String);
    await mapPurchaseLines(await actorOf(), id, nos.map((lineNo, i) => ({
      lineNo, treatment: kinds[i] === "despesa" || kinds[i] === "equipamento" ? kinds[i] as "despesa" : "estoque",
      itemId: kinds[i] === "despesa" || kinds[i] === "equipamento" ? null : items[i] || null, factor: factors[i],
    })));
    if (str(f, "op") === "parcelar") {
      const plan = await splitInstallments(await actorOf(), id, { count: str(f, "splitCount"), firstDueOn: str(f, "splitFirst"), everyDays: str(f, "splitEvery") || "30" });
      revalidatePath(`/app/compras/${id}`);
      return { ok: true, message: plan.length > 1 ? `Dividido em ${plan.length} parcelas. Confira os vencimentos e marque as pagas.` : "Parcela única.", at: Date.now() };
    }
    if (str(f, "op") === "lancar") {
      const payments = f.getAll("parcelKey").map(String).map((key) => ({
        key, paid: f.get(`paid_${key}`) === "on", paidOn: str(f, `paidOn_${key}`), accountId: str(f, `acc_${key}`), dueOn: str(f, `due_${key}`),
        category: str(f, `cat_${key}`),
      }));
      const card = str(f, "payMode") === "cartao" ? { cardId: str(f, "cardId"), installments: str(f, "cardInstallments") || "1" } : null;
      await postPurchase(await actorOf(), id, payments, card);
      for (const p of [`/app/compras/${id}`, "/app/financeiro", "/app/estoque", "/app"]) revalidatePath(p);
      return { ok: true, message: card ? "Nota lançada: estoque atualizado e compra na fatura do cartão." : "Nota lançada: estoque, custo médio e contas a pagar atualizados.", at: Date.now() };
    }
    revalidatePath(`/app/compras/${id}`);
    return { ok: true, message: "Linhas salvas.", at: Date.now() };
  } catch (e) { return toFormState(e); }
}

export async function createItemsAction(_: FormState, f: FormData): Promise<FormState> {
  const id = str(f, "id");
  try {
    // janela: uma linha por produto, com "criar_<n>", "name_<n>" e "kind_<n>"; sem a janela, lineNos + kind
    const picked = [...f.keys()].filter((k) => k.startsWith("criar_")).map((k) => Number(k.slice(6)));
    const nos = picked.length ? picked : str(f, "lineNos").split(",").map(Number).filter(Boolean);
    if (!nos.length) return { error: "Marque pelo menos um produto para criar.", at: Date.now() };
    type K = "materia_prima" | "embalagem" | "componente";
    const names = Object.fromEntries(nos.map((n) => [n, str(f, `name_${n}`)]));
    const kinds = Object.fromEntries(nos.map((n) => [n, (str(f, `kind_${n}`) || str(f, "kind") || "materia_prima") as K]));
    const r = await createItemsFromLines(await actorOf(), id, { lineNos: nos, kind: (str(f, "kind") || "materia_prima") as K, names, kinds });
    revalidatePath(`/app/compras/${id}`);
    return { ok: true, at: Date.now(), message: [r.created ? `${r.created} item(ns) criado(s) no catálogo` : "", r.linked ? `${r.linked} já existia(m) e foi(ram) ligado(s) sem duplicar` : ""].filter(Boolean).join("; ") + "." };
  } catch (e) { return toFormState(e); }
}

export async function discardPurchaseAction(_: FormState, f: FormData): Promise<FormState> {
  try { await discardPurchase(await actorOf(), str(f, "id")); } catch (e) { return toFormState(e); }
  redirect("/app/compras");
}

export async function cancelPurchaseAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    await cancelPurchase(await actorOf(), str(f, "id"), str(f, "reason"));
    revalidatePath(`/app/compras/${str(f, "id")}`);
    return { ok: true, message: "Nota cancelada: estoque e custo médio recompostos.", at: Date.now() };
  } catch (e) { return toFormState(e); }
}

function supplierFields(f: FormData) {
  return { name: str(f, "name"), doc: str(f, "doc"), email: str(f, "email"), phone: str(f, "phone"), notes: str(f, "notes") };
}

export async function createSupplierAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    await createSupplier(await actorOf(), supplierFields(f));
    revalidatePath("/app/fornecedores");
    return { ok: true, message: "Fornecedor cadastrado.", at: Date.now() };
  } catch (e) { return toFormState(e); }
}

export async function updateSupplierAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    await updateSupplier(await actorOf(), str(f, "id"), supplierFields(f));
    revalidatePath("/app/fornecedores");
    return { ok: true, message: "Fornecedor salvo.", at: Date.now() };
  } catch (e) { return toFormState(e); }
}
