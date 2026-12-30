/**
 * Regra da caixa de 15 da Coleção Origem (decidida pelo Daniel em 07/12/2026).
 * Função pura (sem banco): serve ao servidor e à prévia na tela.
 *
 * Padrão: 9 Comuns + 4 Incomuns + 2 Raros. A cada 6 caixas, Mítica (8 + 4 + 2 + Jesus).
 * A cada 50, Reluzente (7 + 4 + 2 + Jesus + 1 Reluzente como 15ª peça). A contagem é global e contínua.
 */
export const BOX_SIZE = 15;
export const RARITY = {
  comum: ["Davi", "Daniel", "Ester", "Salomão", "Sansão", "Jonas"],
  incomum: ["Pedro", "Paulo", "Leão da Cova", "Baleia de Jonas"],
  raro: ["Noé", "Abraão", "Moisés", "Maria"],
  mitico: ["Jesus"],
} as const;
/** Só Raros e o Mítico podem ser Reluzentes. */
export const SHINY = [...RARITY.raro, ...RARITY.mitico];

export type BoxKind = "padrao" | "mitica" | "reluzente";
export const BOX_KIND_LABEL: Record<BoxKind, string> = { padrao: "Padrão", mitica: "Mítica", reluzente: "Reluzente" };
export type Box = { no: number; kind: BoxKind; items: { name: string; qty: number; shiny?: boolean }[]; total: number };

const RARE_PAIRS = [[0, 1], [2, 3], [0, 2], [1, 3], [0, 3], [1, 2]] as const;   // em 6 caixas, cada Raro aparece 3 vezes

const doublesOf = (no: number) => { const k = boxKind(no); return k === "padrao" ? 3 : k === "mitica" ? 2 : 1; };
function doublesBefore(no: number) { let s = 0; for (let k = 1; k < no; k++) s += doublesOf(k); return s; }

export function boxKind(no: number): BoxKind {
  if (no % 50 === 0) return "reluzente";
  if (no % 6 === 0) return "mitica";
  return "padrao";
}

/** O que vai na caixa nº `no`. */
export function boxOf(no: number): Box {
  const kind = boxKind(no);
  const commons = kind === "padrao" ? 9 : kind === "mitica" ? 8 : 7;
  const items: Box["items"] = [];
  // Comuns: todos os 6 ao menos 1; os que levam 2 rodam a cada caixa
  const doubles = commons - RARITY.comum.length;
  // os "segundos" Comuns seguem uma fila global: cada caixa continua de onde a anterior parou
  const start = doublesBefore(no) % RARITY.comum.length;
  for (let k = 0; k < RARITY.comum.length; k++) {
    const name = RARITY.comum[(start + k) % RARITY.comum.length];
    items.push({ name, qty: k < doubles ? 2 : 1 });
  }
  for (const name of RARITY.incomum) items.push({ name, qty: 1 });
  const [a, b] = RARE_PAIRS[(no - 1) % RARE_PAIRS.length];
  items.push({ name: RARITY.raro[a], qty: 1 }, { name: RARITY.raro[b], qty: 1 });
  if (kind !== "padrao") items.push({ name: RARITY.mitico[0], qty: 1 });
  if (kind === "reluzente") items.push({ name: SHINY[(no / 50 - 1) % SHINY.length], qty: 1, shiny: true });
  return { no, kind, items, total: items.reduce((x, i) => x + i.qty, 0) };
}

/** Caixas de `first` a `first + count - 1`, com o total por personagem (Reluzente à parte). */
export function planBoxes(first: number, count: number) {
  const boxes = Array.from({ length: count }, (_, i) => boxOf(first + i));
  const totals = new Map<string, number>();
  let shiny = 0;
  for (const b of boxes) for (const it of b.items) {
    if (it.shiny) { shiny++; totals.set(`${it.name} (Reluzente)`, (totals.get(`${it.name} (Reluzente)`) ?? 0) + it.qty); }
    else totals.set(it.name, (totals.get(it.name) ?? 0) + it.qty);
  }
  const order: string[] = [...RARITY.comum, ...RARITY.incomum, ...RARITY.raro, ...RARITY.mitico];
  const byName = [...totals.entries()].sort((x, y) => {
    const ix = order.indexOf(x[0].replace(/ \(Reluzente\)$/, "")), iy = order.indexOf(y[0].replace(/ \(Reluzente\)$/, ""));
    return ix - iy || x[0].localeCompare(y[0]);
  }).map(([name, qty]) => ({ name, qty, rarity: rarityOf(name.replace(/ \(Reluzente\)$/, "")) }));
  return {
    first, last: first + count - 1, boxes, totals: byName, packs: boxes.reduce((x, b) => x + b.total, 0), shiny,
    kinds: { padrao: boxes.filter((b) => b.kind === "padrao").length, mitica: boxes.filter((b) => b.kind === "mitica").length, reluzente: boxes.filter((b) => b.kind === "reluzente").length },
  };
}

export function rarityOf(name: string): keyof typeof RARITY | null {
  for (const k of Object.keys(RARITY) as (keyof typeof RARITY)[]) if ((RARITY[k] as readonly string[]).includes(name)) return k;
  return null;
}
