/**
 * Leitor mínimo de planilhas .xlsx (sem dependência nova): o xlsx é um zip com XMLs dentro.
 * Lê a primeira planilha e devolve as células como texto/número, linha a linha. Só leitura.
 * Limites: arquivo até 10 MB, até 20 mil linhas e 200 colunas; recusa zip com XML declarando entidades.
 */
import { inflateRawSync } from "node:zlib";
import { XMLParser } from "fast-xml-parser";

export class XlsxError extends Error {}

type Entry = { name: string; method: number; compSize: number; size: number; offset: number };

function entries(buf: Buffer): Entry[] {
  // fim do diretório central (assinatura 0x06054b50), procurado do fim para o começo
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new XlsxError("Não é um arquivo Excel (.xlsx) válido.");
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out: Entry[] = [];
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new XlsxError("Arquivo Excel corrompido.");
    const method = buf.readUInt16LE(p + 10), compSize = buf.readUInt32LE(p + 20), size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28), extraLen = buf.readUInt16LE(p + 30), commentLen = buf.readUInt16LE(p + 32);
    const offset = buf.readUInt32LE(p + 42);
    out.push({ name: buf.subarray(p + 46, p + 46 + nameLen).toString("utf8"), method, compSize, size, offset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

function read(buf: Buffer, e: Entry): string {
  if (e.size > 50_000_000) throw new XlsxError("Planilha grande demais.");
  const h = e.offset;
  if (buf.readUInt32LE(h) !== 0x04034b50) throw new XlsxError("Arquivo Excel corrompido.");
  const start = h + 30 + buf.readUInt16LE(h + 26) + buf.readUInt16LE(h + 28);
  const data = buf.subarray(start, start + e.compSize);
  const raw = e.method === 0 ? data : e.method === 8 ? inflateRawSync(data, { maxOutputLength: 60_000_000 }) : null;
  if (!raw) throw new XlsxError("Compressão do Excel não suportada.");
  const xml = raw.toString("utf8");
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new XlsxError("Planilha com conteúdo não permitido.");
  return xml;
}

const parser = new XMLParser({
  ignoreAttributes: false, attributeNamePrefix: "@", removeNSPrefix: true, parseTagValue: false, trimValues: false, htmlEntities: true,
  isArray: (name) => ["si", "r", "row", "c", "sheet", "Relationship"].includes(name),
});
type Node = Record<string, unknown>;
const obj = (v: unknown): Node => (v && typeof v === "object" ? (v as Node) : {});
const textOf = (v: unknown): string => {
  if (v === undefined || v === null) return "";
  if (typeof v === "string" || typeof v === "number") return String(v);
  const o = obj(v);
  return "#text" in o ? String(o["#text"]) : "";
};

/** Coluna "AB" → 27 (base 0: 27). */
function colIndex(ref: string) {
  const letters = ref.replace(/\d+/g, "");
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

export type Cell = string | number | null;

/** Primeira planilha como matriz de células (linhas vazias viram arrays vazios). */
export function readFirstSheet(buf: Buffer): Cell[][] {
  if (buf.length > 10_000_000) throw new XlsxError("Arquivo grande demais (máximo 10 MB).");
  const list = entries(buf);
  const find = (name: string) => list.find((e) => e.name === name);
  // descobre a primeira planilha pelo workbook (não presume sheet1.xml)
  let sheetPath = "xl/worksheets/sheet1.xml";
  const wb = find("xl/workbook.xml"), rels = find("xl/_rels/workbook.xml.rels");
  if (wb && rels) {
    const sheets = (obj(obj(parser.parse(read(buf, wb)).workbook).sheets).sheet as unknown[] | undefined) ?? [];
    const rid = obj(sheets[0])["@id"] as string | undefined;
    const rel = ((obj(parser.parse(read(buf, rels)).Relationships).Relationship as unknown[]) ?? []).map(obj).find((r) => r["@Id"] === rid);
    if (rel?.["@Target"]) sheetPath = String(rel["@Target"]).replace(/^\/?(xl\/)?/, "xl/");
  }
  const sheet = find(sheetPath);
  if (!sheet) throw new XlsxError("Planilha não encontrada dentro do arquivo.");
  const ss = find("xl/sharedStrings.xml");
  const shared: string[] = ss
    ? ((obj(parser.parse(read(buf, ss)).sst).si as unknown[]) ?? []).map((si) => {
        const o = obj(si);
        if (o.t !== undefined) return textOf(o.t);
        return ((o.r as unknown[]) ?? []).map((r) => textOf(obj(r).t)).join("");
      })
    : [];
  const rows = (obj(obj(parser.parse(read(buf, sheet)).worksheet).sheetData).row as unknown[]) ?? [];
  if (rows.length > 20_000) throw new XlsxError("Planilha com linhas demais (máximo 20 mil).");
  const out: Cell[][] = [];
  for (const r of rows) {
    const ro = obj(r);
    const idx = Number(ro["@r"] ?? out.length + 1) - 1;
    const line: Cell[] = [];
    for (const c of (ro.c as unknown[]) ?? []) {
      const co = obj(c);
      const col = colIndex(String(co["@r"] ?? ""));
      if (col < 0 || col > 200) continue;
      const t = co["@t"], v = textOf(co.v);
      let val: Cell = null;
      if (t === "s") val = shared[Number(v)] ?? "";
      else if (t === "inlineStr") val = textOf(obj(co.is).t);
      else if (t === "str" || t === "b") val = v;
      else if (v !== "") val = Number.isFinite(Number(v)) ? Number(v) : v;
      line[col] = val;
    }
    out[idx] = line;
  }
  for (let i = 0; i < out.length; i++) if (!out[i]) out[i] = [];
  return out;
}

/** Arquivos de texto de dentro de um .zip (ex.: XMLs de notas). Mesmos limites e a mesma recusa de entidades. */
export function zipTexts(buf: Buffer, accept: (name: string) => boolean, max = 1000): { name: string; content: string }[] {
  const list = entries(buf).filter((e) => !e.name.endsWith("/") && accept(e.name));
  if (list.length > max) throw new XlsxError(`O zip tem arquivos demais (máximo ${max}).`);
  return list.map((e) => ({ name: e.name.split("/").pop() ?? e.name, content: read(buf, e) }));
}
