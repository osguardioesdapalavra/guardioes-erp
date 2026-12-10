/**
 * Carga inicial da Coleção Origem (Guardiões da Palavra), a partir dos dados oficiais:
 * personagens e raridades (claude/personagens.md / producao-briefing.md), preços normais
 * do checkout (comum.mjs, 19/10/2026) e custos de referência do modelo financeiro.
 * Idempotente: só cria o que não existe (pelo SKU) e não altera itens já cadastrados.
 * Não cria saldo de estoque: estoque só nasce de movimentos reais.
 */
import { and, eq, inArray } from "drizzle-orm";
import { itemComponents, items, shippingSettings } from "@/server/db/schema";
import { audit } from "@/server/modules/audit/audit";
import { runAs, type Actor } from "@/server/modules/access/context";

type Seed = {
  sku: string; name: string; kind: "produto" | "kit" | "materia_prima" | "embalagem" | "componente";
  sellable?: boolean; price?: string; costRef?: string; category?: string; brand?: string;
  attributes?: Record<string, string>; description?: string;
};

export const PERSONAGENS: [string, string, string, boolean?][] = [
  ["01", "Noé", "Raro"], ["02", "Abraão", "Raro"], ["03", "Moisés", "Raro"], ["04", "Sansão", "Comum"],
  ["05", "Davi", "Comum"], ["06", "Salomão", "Comum"], ["07", "Jonas", "Comum"], ["08", "Baleia de Jonas", "Incomum", true],
  ["09", "Daniel", "Comum"], ["10", "Leão da Cova", "Incomum", true], ["11", "Ester", "Comum"], ["12", "Maria", "Raro"],
  ["13", "Jesus", "Mítico"], ["14", "Pedro", "Incomum"], ["15", "Paulo", "Incomum"],
];

/** Tiragem por lote de 200 pacotes (fórmula 6-4-4-1). Usada pelo planejamento de produção. */
export const TIRAGEM_200: Record<string, number> = { Comum: 20, Incomum: 12, Raro: 7, Mítico: 4 };

const slug = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/-+$/, "");

export const SEED_ORIGEM: Seed[] = [
  ...PERSONAGENS.map(([n, nome, raridade, companheiro]): Seed => ({
    sku: `ORI-${n}-${slug(nome)}`.slice(0, 40), name: `Guardião ${n} · ${nome}`, kind: "produto", category: "Miniatura",
    attributes: { colecao: "Origem", capitulo: "1", numero: n, personagem: nome, raridade, material: "PLA",
      altura_cm: "5", ...(companheiro ? { tipo: "Companheiro" } : {}), tiragem_por_200: String(TIRAGEM_200[raridade]) },
  })),
  { sku: "PACOTE-ORIGEM", name: "Pacote surpresa · Coleção Origem", kind: "produto",   // item de estoque: o que se vende são os kits
    category: "Blind box", description: "1 Guardião surpresa + 1 ficha do personagem, em sachê lacrado.",
    attributes: { colecao: "Origem", conteudo: "1 miniatura sorteada + 1 ficha" } },
  { sku: "KIT-1", name: "1 Blind Box", kind: "kit", sellable: true, price: "49.90", category: "Kit",
    attributes: { pacotes: "1", frete: "19.90" } },
  { sku: "KIT-3", name: "3 Blind Boxes · Combo Explorador", kind: "kit", sellable: true, price: "119.70", category: "Kit",
    attributes: { pacotes: "3", frete: "19.90" } },
  { sku: "KIT-6", name: "6 Blind Boxes · Colecionador Mestre", kind: "kit", sellable: true, price: "197.40", category: "Kit",
    attributes: { pacotes: "6", frete: "0" } },
  { sku: "PLAQUINHA-FUNDADOR", name: "Plaquinha Guardião Fundador (numerada)", kind: "produto", category: "Brinde",
    description: "Uma por pedido do Lote Fundador: \"Guardião Fundador nº X/200\".", attributes: { lote: "Fundador" } },
  { sku: "SACHE-100X150", name: "Sachê 3 soldas 100 × 150 mm", kind: "embalagem", brand: "Packster", costRef: "4.0000",
    category: "Embalagem do pacote", attributes: { fornecedor: "Packster", medida_mm: "100x150" } },
  { sku: "FICHA-PERSONAGEM", name: "Ficha / panfleto do personagem", kind: "componente", costRef: "0.5000",
    category: "Impresso" },
  { sku: "ENVELOPE-ENVIO", name: "Envelope de envio", kind: "embalagem", costRef: "1.0000",
    category: "Expedição", description: "Pedido com até 6 itens (Configurações › Expedição)." },
  { sku: "CAIXA-ENVIO", name: "Caixa de envio + enchimento", kind: "embalagem", costRef: "2.0000",
    category: "Expedição", description: "Pedido com mais de 6 itens (Configurações › Expedição)." },
];

const COMPOSICAO: Record<string, [string, string][]> = {
  "PACOTE-ORIGEM": [["SACHE-100X150", "1"], ["FICHA-PERSONAGEM", "1"]],
  // a embalagem de envio NÃO entra no kit: é escolhida por pedido na separação (envelope ou caixa)
  "KIT-1": [["PACOTE-ORIGEM", "1"]],
  "KIT-3": [["PACOTE-ORIGEM", "3"]],
  "KIT-6": [["PACOTE-ORIGEM", "6"]],
};

export async function seedColecaoOrigem(actor: Actor) {
  return runAs(actor, "catalog.manage", async (tx) => {
    const skus = SEED_ORIGEM.map((s) => s.sku);
    const existing = await tx.select({ id: items.id, sku: items.sku }).from(items).where(inArray(items.sku, skus));
    const have = new Set(existing.map((e) => e.sku));
    const toCreate = SEED_ORIGEM.filter((s) => !have.has(s.sku));
    if (toCreate.length) {
      await tx.insert(items).values(toCreate.map((s) => ({
        orgId: actor.orgId, sku: s.sku, name: s.name, kind: s.kind, unit: "un" as const, sellable: !!s.sellable,
        stockTracked: s.kind !== "kit", price: s.price ?? null, costRef: s.costRef ?? null, category: s.category ?? null,
        brand: s.brand ?? null, description: s.description ?? null, attributes: s.attributes ?? {},
      })));
    }
    const all = await tx.select({ id: items.id, sku: items.sku }).from(items).where(inArray(items.sku, skus));
    const id = new Map(all.map((a) => [a.sku, a.id]));
    let composicoes = 0;
    for (const [parent, comps] of Object.entries(COMPOSICAO)) {
      const pid = id.get(parent)!;
      const [has] = await tx.select({ p: itemComponents.parentId }).from(itemComponents)
        .where(and(eq(itemComponents.parentId, pid))).limit(1);
      if (has) continue;   // já tem composição: respeita o que o usuário definiu
      await tx.insert(itemComponents).values(comps.map(([c, q]) => ({ orgId: actor.orgId, parentId: pid, componentId: id.get(c)!, qty: q })));
      composicoes++;
    }
    // expedição: envelope até 6 itens, caixa acima (só se ainda não foi configurada)
    await tx.insert(shippingSettings).values({ orgId: actor.orgId, envelopeItemId: id.get("ENVELOPE-ENVIO")!, boxItemId: id.get("CAIXA-ENVIO")!,
      envelopeMaxItems: 6 }).onConflictDoNothing();
    await audit(tx, { orgId: actor.orgId, actorUserId: actor.userId, action: "catalog.seed_origem", entityType: "catalog",
      ip: actor.ip, data: { criados: toCreate.map((s) => s.sku), composicoes } });
    return { created: toCreate.length, skipped: SEED_ORIGEM.length - toCreate.length, composicoes };
  });
}
