/**
 * Leitura de XML de NF-e (modelo 55) e CT-e (modelo 57). Só lê: não grava nada.
 *
 * NF-e: fornecedor, número, chave, itens e totais. Para quem não recupera imposto (não contribuinte),
 * IPI, ICMS-ST e "outras despesas" fazem parte do custo: entram como "outras despesas" da compra.
 * Por isso outras = vNF − (vProd − vDesc + vFrete + vSeg), e o total bate sempre com o valor da nota.
 * CT-e: valor do frete e as chaves das NF-e transportadas (o frete vai para essas notas).
 */
import { XMLParser } from "fast-xml-parser";
import { parseMoney, type Cents } from "@/server/lib/money";

export type NfeLine = {
  lineNo: number; supplierCode: string | null; gtin: string | null; description: string; ncm: string | null; purchaseUnit: string | null;
  qty: string; unitPrice: string; lineTotal: Cents;
  freight: Cents; insurance: Cents; discount: Cents; other: Cents;   // o que a própria nota atribui ao item
};
export type NfeDoc = {
  kind: "nfe"; accessKey: string; number: string; series: string | null; issuedOn: string | null;
  supplier: { doc: string | null; name: string };
  products: Cents; freight: Cents; insurance: Cents; discount: Cents; other: Cents; total: Cents;
  lines: NfeLine[];
  /** duplicatas (cobr/dup): o que o fornecedor cobra e quando */
  installments: { n: string; dueOn: string; amount: Cents }[];
  /** forma de pagamento declarada (pag), ex.: "Cartão de crédito · à vista" */
  paymentHint: string | null; paidUpfront: boolean;
};
export type CteDoc = {
  kind: "cte"; accessKey: string; number: string | null; issuedOn: string | null;
  carrier: { doc: string | null; name: string }; value: Cents; nfeKeys: string[];
};

const parser = new XMLParser({
  ignoreAttributes: false, attributeNamePrefix: "@", removeNSPrefix: true, parseTagValue: false, trimValues: true,
  isArray: (name) => ["det", "infNFe", "chave", "detPag", "dup"].includes(name),
});

type Node = Record<string, unknown>;
const obj = (v: unknown): Node => (v && typeof v === "object" ? (v as Node) : {});
const str = (v: unknown): string | null => (v === undefined || v === null || v === "" ? null : String(v));
const money = (v: unknown): Cents => (str(v) ? parseMoney(String(v)) : 0n);
const first = (v: unknown) => (Array.isArray(v) ? v[0] : v);

export class DocError extends Error {}

/** tPag da NF-e → nome. IMMEDIATE: o dinheiro sai na hora (cartão de crédito conta como pago: a fatura é outra conta). */
const PAY_KIND: Record<string, string> = { "01": "Dinheiro", "02": "Cheque", "03": "Cartão de crédito", "04": "Cartão de débito",
  "05": "Crédito loja", "15": "Boleto", "16": "Depósito", "17": "Pix", "18": "Transferência", "19": "Cashback", "90": "Sem pagamento", "99": "Outro" };
const IMMEDIATE = new Set(["01", "03", "04", "16", "17", "18"]);

export function parseFiscalXml(xml: string): NfeDoc | CteDoc {
  if (xml.length > 2_000_000) throw new DocError("Arquivo grande demais para uma nota.");
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new DocError("XML com declaração não permitida.");
  let root: Node;
  try { root = parser.parse(xml) as Node; } catch { throw new DocError("Não é um XML válido."); }
  const nfe = obj(obj(root.nfeProc).NFe ?? root.NFe);
  if (nfe.infNFe) return readNfe(obj(first(nfe.infNFe)), obj(obj(root.nfeProc).protNFe));
  const cte = obj(obj(root.cteProc).CTe ?? root.CTe);
  if (cte.infCte) return readCte(obj(cte.infCte), obj(obj(root.cteProc).protCTe));
  throw new DocError("O arquivo não é uma NF-e nem um CT-e.");
}

function keyFrom(id: unknown, prot: Node, protField: string): string {
  const fromId = str(id)?.replace(/^(NFe|CTe)/, "") ?? null;
  const fromProt = str(obj(prot.infProt)[protField]);
  const k = fromId ?? fromProt;
  if (!k || !/^\d{44}$/.test(k)) throw new DocError("Chave de acesso não encontrada no XML.");
  return k;
}

function readNfe(inf: Node, prot: Node): NfeDoc {
  const ide = obj(inf.ide), emit = obj(inf.emit), tot = obj(obj(inf.total).ICMSTot);
  const dets = (inf.det as unknown[] | undefined) ?? [];
  if (!dets.length) throw new DocError("A nota não tem itens.");
  const lines: NfeLine[] = dets.map((d, i) => {
    const det = obj(d), p = obj(det.prod), imp = obj(det.imposto);
    const ipi = obj(obj(imp.IPI).IPITrib);
    const icms = Object.values(obj(imp.ICMS)).map(obj)[0] ?? {};
    const other = money(p.vOutro) + money(ipi.vIPI) + money(icms.vICMSST) + money(icms.vFCPST) + money(obj(imp.II).vII);
    return {
      lineNo: Number(str(det["@nItem"]) ?? i + 1),
      supplierCode: str(p.cProd), gtin: [str(p.cEAN), str(p.cEANTrib)].find((g) => !!g && /^\d{8,14}$/.test(g)) ?? null, description: String(str(p.xProd) ?? "Item").slice(0, 200),
      ncm: str(p.NCM) && /^\d{8}$/.test(String(p.NCM)) ? String(p.NCM) : null, purchaseUnit: str(p.uCom)?.slice(0, 10) ?? null,
      qty: String(str(p.qCom) ?? "1"), unitPrice: String(str(p.vUnCom) ?? "0"), lineTotal: money(p.vProd),
      freight: money(p.vFrete), insurance: money(p.vSeg), discount: money(p.vDesc), other,
    };
  });
  const products = money(tot.vProd), freight = money(tot.vFrete), insurance = money(tot.vSeg), discount = money(tot.vDesc);
  const total = money(tot.vNF);
  const other = total - (products - discount + freight + insurance);
  if (other < 0n) throw new DocError("Totais da nota não fecham (vNF menor que produtos − desconto + frete + seguro).");
  const dhEmi = str(ide.dhEmi) ?? str(ide.dEmi);
  const installments = ((obj(inf.cobr).dup as unknown[] | undefined) ?? []).map((d, i) => {
    const o = obj(d);
    return { n: String(str(o.nDup) ?? i + 1).slice(0, 20), dueOn: String(str(o.dVenc) ?? ""), amount: money(o.vDup) };
  }).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d.dueOn) && d.amount > 0n);
  const pays = ((obj(inf.pag).detPag as unknown[] | undefined) ?? []).map(obj);
  const methods = [...new Set(pays.map((p) => PAY_KIND[String(str(p.tPag) ?? "")] ?? "Outro"))];
  const upfront = pays.length > 0 && pays.every((p) => str(p.indPag) === "0" && IMMEDIATE.has(String(str(p.tPag) ?? "")));
  const paymentHint = pays.length ? `${methods.join(" + ")}${pays.every((p) => str(p.indPag) === "0") ? " · à vista" : pays.some((p) => str(p.indPag) === "1") ? " · a prazo" : ""}` : null;
  return {
    installments, paymentHint, paidUpfront: upfront,
    kind: "nfe", accessKey: keyFrom(inf["@Id"], prot, "chNFe"), number: String(str(ide.nNF) ?? ""), series: str(ide.serie),
    issuedOn: dhEmi ? dhEmi.slice(0, 10) : null,
    supplier: { doc: str(emit.CNPJ) ?? str(emit.CPF), name: String(str(emit.xNome) ?? "Fornecedor").slice(0, 160) },
    products, freight, insurance, discount, other, total, lines,
  };
}

function readCte(inf: Node, prot: Node): CteDoc {
  const ide = obj(inf.ide), emit = obj(inf.emit), prest = obj(inf.vPrest);
  const docs = obj(obj(inf.infCTeNorm).infDoc);
  const keys = ((docs.infNFe as unknown[] | undefined) ?? []).flatMap((n) => {
    const c = obj(n).chave;
    return (Array.isArray(c) ? c : [c]).map(str).filter((k): k is string => !!k && /^\d{44}$/.test(k));
  });
  const dhEmi = str(ide.dhEmi);
  return {
    kind: "cte", accessKey: keyFrom(inf["@Id"], prot, "chCTe"), number: str(ide.nCT), issuedOn: dhEmi ? dhEmi.slice(0, 10) : null,
    carrier: { doc: str(emit.CNPJ) ?? str(emit.CPF), name: String(str(emit.xNome) ?? "Transportadora").slice(0, 160) },
    value: money(prest.vTPrest), nfeKeys: [...new Set(keys)],
  };
}

/** "Filamento PLA … 1Kg Roxo" → 1000 (gramas por unidade da nota); null se não der para saber. */
export function gramsPerUnitFromText(description: string): number | null {
  const m = description.match(/(\d+(?:[.,]\d+)?)\s?kg\b/i);
  if (m) return Math.round(Number(m[1].replace(",", ".")) * 1000);
  const g = description.match(/(\d{2,5})\s?g\b/i);
  return g ? Number(g[1]) : null;
}

