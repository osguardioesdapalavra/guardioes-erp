/**
 * Reconhecer o item do catálogo a partir da linha da nota (código do fornecedor → código de barras → nome).
 *
 * Regra do Daniel (18/11): **marca, linha e cor têm de ser exatamente as mesmas.** "Marrom" ≠ "Marrom Cacau";
 * o Marrom da Dynalabs ≠ o Marrom da Bambu Lab. Só é o mesmo item quando é o mesmo produto (mesma marca, linha,
 * material e cor) comprado de outro fornecedor, com diferença só de escrita (maiúsculas, "1.75mm" × "1,75mm",
 * "1Kg." × "1kg", "com carretel reutilizável"). Sem sugestões aproximadas: ou é igual, ou é item novo.
 *
 * O nome do item mantém marca, linha, material e cor na ordem da nota (é por ele que o Daniel acha o filamento
 * na hora de imprimir): "Filamento PLA Boutique Dynalabs Areia 1.75mm 1Kg" → "PLA Boutique Dynalabs Areia".
 */

/** Palavras que não distinguem um produto (texto de venda, embalagem, medidas são tratadas à parte). */
const NOISE = new Set([
  "filamento", "filament", "para", "p", "pra", "impressora", "impressoras", "3d", "adequado", "adequada", "de", "da", "do", "com", "e", "em",
  "carretel", "reutilizavel", "reutilizável", "refil", "rolo", "bobina", "un", "und", "unidade", "original", "novo", "nova", "for", "printer",
]);
const MATERIALS = new Set(["pla", "petg", "abs", "asa", "tpu", "pla+", "hips", "nylon", "pc", "pva", "resina"]);
/** medida (1.75mm, 1kg, 1,75) sai; número sozinho fica (código de cor: "Skin 162") */
const MEASURE = /^(\d+([.,]\d+)?(mm|kg|g|ml|cm)|\d+[.,]\d+)\.?$/i;

const fold = (w: string) => w.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/^[^a-z0-9+]+|[^a-z0-9+]+$/g, "");

/** Palavras que definem o produto: marca, linha, material, cor, acabamento (sem medidas e sem texto de venda). */
export function keyWords(text: string): string[] {
  return text.replace(/(\d)[,.](\d)/g, "$1.$2").replace(/(\d)\s+(mm|kg|g)\b/gi, "$1$2").split(/[\s/\-–—,;()]+/).map(fold)
    .filter((w) => w && !NOISE.has(w) && !MEASURE.test(w));
}
/** Compatível com o nome antigo usado nos testes. */
export const normalize = keyWords;

/** Nome do item novo: o texto da nota sem "Filamento", medidas e texto de venda, na mesma ordem e grafia. */
export function shortName(description: string): string {
  const out = description.replace(/(\d)\s+(mm|kg|g)\b/gi, "$1$2").split(/\s+/).filter((w) => {
    const f = fold(w);
    return f && !NOISE.has(f) && !MEASURE.test(f) && !/^[-–—/]+$/.test(w);
  }).map((w) => w.replace(/[.,;]+$/, "")).map((w) => (MATERIALS.has(fold(w)) ? w.toUpperCase() : w));
  return (out.join(" ").trim() || description).slice(0, 160);
}

export type Candidate = { id: string; sku: string; name: string; gtin?: string | null; unit?: string };
export type Match = { item: Candidate; score: number; sure: boolean; by: "gtin" | "nome" };

/** Igual = as mesmas palavras de produto (em qualquer ordem). Só liga se houver exatamente um item assim. */
export function bestMatch(line: { description: string; gtin?: string | null }, cands: Candidate[]): Match | null {
  const g = line.gtin && /^\d{8,14}$/.test(line.gtin) ? line.gtin : null;
  if (g) {
    const hit = cands.filter((c) => c.gtin === g);
    if (hit.length === 1) return { item: hit[0], score: 1, sure: true, by: "gtin" };
  }
  const L = new Set(keyWords(line.description));
  if (L.size < 2) return null;
  const same = cands.filter((c) => {
    const C = new Set(keyWords(c.name));
    return C.size === L.size && [...C].every((w) => L.has(w));
  });
  return same.length === 1 ? { item: same[0], score: 1, sure: true, by: "nome" } : null;
}

