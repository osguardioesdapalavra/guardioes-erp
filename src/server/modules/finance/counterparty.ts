/**
 * Fornecedor / cliente dos lançamentos: um nome por empresa.
 * Sugere os nomes que já existem (fornecedores cadastrados, clientes e o que já foi lançado) e evita
 * "Formigari" num dia e "Formigari Informática" no outro: igual com outra grafia vira o nome já usado;
 * parecido pede confirmação; nome novo de despesa já entra no cadastro de fornecedores.
 */
import { and, eq, isNull, sql } from "drizzle-orm";
import type { Tx } from "@/server/db/client";
import { customers, finEntries, suppliers } from "@/server/db/schema";
import { DomainError } from "@/server/lib/errors";
import { runAs, type Actor } from "@/server/modules/access/context";

type Dir = "pagar" | "receber";
const SUFFIX = new Set(["ltda", "me", "mei", "epp", "eireli", "sa", "s/a", "s.a", "cia", "e", "de", "da", "do", "das", "dos"]);

/** "Formigari Informática LTDA." → "formigari informatica" (sem acento, pontuação nem sufixo de empresa). */
export function normName(s: string) {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/).filter((w) => w && !SUFFIX.has(w)).join(" ");
}

/** Mesma empresa escrita de outro jeito? (uma é começo da outra, por palavra inteira, ou mesma 1ª palavra longa) */
export function looksSame(a: string, b: string) {
  const x = normName(a), y = normName(b);
  if (!x || !y || x === y) return false;
  if (x.startsWith(`${y} `) || y.startsWith(`${x} `)) return true;
  const fx = x.split(" ")[0], fy = y.split(" ")[0];
  return fx === fy && fx.length >= 5;
}

async function namesTx(tx: Tx, dir: Dir): Promise<string[]> {
  const fromEntries = (await tx.selectDistinct({ n: finEntries.counterparty }).from(finEntries)
    .where(and(eq(finEntries.direction, dir), sql`${finEntries.counterparty} is not null`, sql`${finEntries.status} <> 'cancelado'`))
    .limit(3000)).map((r) => r.n!);
  const registered = dir === "pagar"
    ? (await tx.select({ n: suppliers.name }).from(suppliers).where(isNull(suppliers.archivedAt)).limit(3000)).map((r) => r.n)
    : (await tx.select({ n: customers.name }).from(customers).limit(3000)).map((r) => r.n);
  const seen = new Map<string, string>();
  for (const n of [...registered, ...fromEntries]) { const t = n.trim(); if (t && !seen.has(t.toLowerCase())) seen.set(t.toLowerCase(), t); }
  return [...seen.values()].sort((a, b) => a.localeCompare(b, "pt-BR"));
}

export async function counterpartyNames(actor: Actor, dir: Dir) {
  return runAs(actor, "finance.read", (tx) => namesTx(tx, dir));
}

/**
 * Nome a gravar. Igual a um existente (maiúsculas, acento, "LTDA") → usa o existente.
 * Parecido → pede para escolher na lista ou confirmar que é outro. Novo em despesa → cadastra o fornecedor.
 */
export async function resolveCounterpartyTx(tx: Tx, orgId: string, dir: Dir, name: string | null, confirmNew: boolean): Promise<string | null> {
  if (!name) return null;
  const all = await namesTx(tx, dir);
  const exact = all.find((n) => n.toLowerCase() === name.toLowerCase()) ?? all.find((n) => normName(n) && normName(n) === normName(name));
  if (exact) return exact;
  const similar = all.filter((n) => looksSame(n, name)).slice(0, 3);
  if (similar.length && !confirmNew) {
    const list = similar.map((n) => `"${n}"`).join(" ou ");
    const msg = `Parecido com ${list}. Escolha o nome da lista, ou marque "É outro ${dir === "pagar" ? "fornecedor" : "cliente"}".`;
    throw new DomainError("validation", msg, { counterparty: msg });
  }
  if (dir === "pagar") await tx.insert(suppliers).values({ orgId, name, notes: "Cadastrado ao lançar uma despesa no Financeiro." });
  return name;
}
