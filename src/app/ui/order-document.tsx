import type { DocData } from "@/server/modules/sales/documents";

/** Documento do pedido (pedido de venda, termo, romaneios). Mesmo desenho na tela interna, no link do cliente e no PDF (imprimir). */

const brl = (v: string | number | null | undefined) =>
  v === null || v === undefined || v === "" ? "—" : Number(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const br = (d?: string | null) => (d ? d.split("-").reverse().join("/") : "—");
const docFmt = (d?: string | null) => {
  if (!d) return null;
  const x = d.replace(/\D/g, "");
  if (x.length === 14) return x.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5");
  if (x.length === 11) return x.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4");
  return d;
};
const phoneFmt = (p?: string | null) => {
  const x = (p ?? "").replace(/\D/g, "");
  if (x.length === 11) return `(${x.slice(0, 2)}) ${x.slice(2, 7)}-${x.slice(7)}`;
  if (x.length === 10) return `(${x.slice(0, 2)}) ${x.slice(2, 6)}-${x.slice(6)}`;
  return p || null;
};

function PartyBox({ label, p }: { label: string; p: DocData["customer"] }) {
  return (
    <div className="doc-party">
      <div className="doc-label">{label}</div>
      <div className="doc-strong">{p.name}</div>
      {p.tradeName && p.tradeName !== p.name && <div>{p.tradeName}</div>}
      {(p.doc || p.ie) && <div>{[p.doc && `${p.doc.replace(/\D/g, "").length === 11 ? "CPF" : "CNPJ"} ${docFmt(p.doc)}`, p.ie && `IE ${p.ie}`].filter(Boolean).join(" · ")}</div>}
      {p.regime && <div>{p.regime}</div>}
      {p.address && <div>{p.address}</div>}
      {(p.contact || p.phone || p.email) && <div>{[p.contact, phoneFmt(p.phone), p.email].filter(Boolean).join(" · ")}</div>}
    </div>
  );
}

function Clauses({ d }: { d: DocData }) {
  const c = d.consign!;
  const who = d.emitter.tradeName || d.emitter.name;
  const items = [
    <>O CONSIGNANTE ({who}) entrega ao CONSIGNATÁRIO ({d.customer.tradeName || d.customer.name}) produtos da linha <b>Os Guardiões da Palavra</b> em consignação, para revenda no estabelecimento do CONSIGNATÁRIO. A mercadoria continua sendo do CONSIGNANTE até ser vendida.</>,
    <>Cada entrega é acompanhada da nota fiscal de remessa em consignação e de um <b>romaneio de entrega</b>, que o CONSIGNATÁRIO confere e assina (ou aceita pelo link) no recebimento.</>,
    <>Preço por pacote ao CONSIGNATÁRIO: <b>{brl(c.packPrice)}</b>.{c.suggested ? <> Preço sugerido ao consumidor: <b>{brl(c.suggested)}</b>.</> : null} O CONSIGNATÁRIO fica com a diferença entre o preço de venda ao consumidor e o preço por pacote.</>,
    <>Acerto: <b>{c.rule.toLowerCase()}</b>. No acerto, as partes contam juntas o que sobrou; o que não estiver no estoque é considerado vendido. O resultado fica registrado no <b>romaneio de acerto</b>, e o CONSIGNANTE emite a nota fiscal de venda do que foi vendido.</>,
    <>Pagamento do que foi vendido: {c.paymentDays > 0 ? <><b>{c.paymentDays} dias</b> após o acerto, por boleto ou Pix</> : <><b>no dia do acerto</b>, por Pix ou dinheiro</>}. Atraso: multa de 2% e juros de 1% ao mês.</>,
    <>O CONSIGNATÁRIO guarda e expõe os produtos com cuidado e responde por perda, furto ou avaria enquanto estiverem sob sua guarda, pagando-os pelo preço por pacote. Defeito de fabricação é trocado pelo CONSIGNANTE sem custo.</>,
    <>Os produtos são <b>colecionáveis decorativos</b>, não destinados a menores de 14 anos, e devem ser expostos dessa forma.</>,
    <>Qualquer das partes pode encerrar a consignação com aviso de 15 dias. No encerramento é feito o acerto final, o CONSIGNATÁRIO paga o vendido e devolve o que sobrou, com nota fiscal de devolução.</>,
    <>O aceite eletrônico deste termo (nome, documento, data, hora e IP registrados) vale como assinatura, nos termos do art. 10, § 2º, da MP 2.200-2/2001.</>,
  ];
  return <ol className="doc-clauses">{items.map((x, i) => <li key={i}>{x}</li>)}</ol>;
}

export function OrderDocument({ d }: { d: DocData }) {
  const qty = d.lines.filter((l) => !l.bonus).reduce((a, l) => a + l.qty, 0);
  return (
    <article className="doc">
      <header className="doc-head">
        <div>
          <div className="doc-brand">{d.emitter.tradeName || d.emitter.name}</div>
          <div className="doc-muted">{[d.emitter.tradeName ? d.emitter.name : null, d.emitter.doc && `CNPJ ${docFmt(d.emitter.doc)}`].filter(Boolean).join(" · ")}</div>
        </div>
        <div className="doc-title">
          <div>{d.title}</div>
          <div className="doc-muted">{d.kind === "termo" ? `Ref. ${d.number}` : `Nº ${d.number}`} · {br(d.issuedOn)}</div>
        </div>
      </header>

      <section className="doc-parties">
        <PartyBox label={d.kind === "termo" ? "Consignante" : "Vendedor"} p={d.emitter} />
        <PartyBox label={d.kind === "termo" || d.kind === "romaneio" || d.kind === "acerto" ? "Consignatário" : "Cliente"} p={d.customer} />
      </section>

      {d.kind === "termo" && <Clauses d={d} />}

      {(d.kind === "pedido" || d.kind === "romaneio") && (
        <table className="doc-table">
          <thead><tr><th>Código</th><th>Produto</th><th className="num">Qtd.</th><th className="num">Unitário</th><th className="num">Total</th></tr></thead>
          <tbody>{d.lines.map((l) => (
            <tr key={`${l.sku}-${l.bonus ? 1 : 0}`}><td className="mono">{l.sku}</td><td>{l.name}{l.bonus && <b> · bonificação</b>}</td><td className="num">{l.qty}</td>
              <td className="num">{l.bonus ? <span className="doc-muted">grátis</span> : brl(l.unitPrice)}</td><td className="num">{l.bonus ? "R$ 0,00" : brl(l.total)}</td></tr>
          ))}</tbody>
          <tfoot>
            {d.kind === "pedido" && Number(d.discount) > 0 && <tr><td colSpan={4}>Desconto</td><td className="num">− {brl(d.discount)}</td></tr>}
            {d.kind === "pedido" && Number(d.shipping) > 0 && <tr><td colSpan={4}>Frete</td><td className="num">{brl(d.shipping)}</td></tr>}
            <tr className="doc-total"><td colSpan={2}>{d.kind === "romaneio" ? "Total em consignação" : "Total do pedido"}</td><td className="num">{qty}</td><td /><td className="num">{brl(d.total)}</td></tr>
          </tfoot>
        </table>
      )}

      {d.kind === "acerto" && d.consign && (
        <>
          <p className="doc-muted">Acerto de {br(d.consign.settledOn)} · preço por pacote {brl(d.consign.packPrice)}</p>
          <table className="doc-table">
            <thead><tr><th>Produto</th><th className="num">Estava</th><th className="num">Sobrou</th><th className="num">Vendido</th><th className="num">Recolhido</th><th className="num">Reposto</th><th className="num">Valor</th></tr></thead>
            <tbody>{d.lines.map((l) => (
              <tr key={l.sku}><td><span className="mono">{l.sku}</span> {l.name}</td><td className="num">{l.before}</td><td className="num">{l.counted}</td><td className="num"><b>{l.sold}</b></td>
                <td className="num">{l.returned}</td><td className="num">{l.restock}</td><td className="num">{brl(l.total)}</td></tr>
            ))}</tbody>
            <tfoot><tr className="doc-total"><td>Total vendido</td><td /><td /><td className="num">{d.lines.reduce((a, l) => a + (l.sold ?? 0), 0)}</td><td /><td /><td className="num">{brl(d.total)}</td></tr></tfoot>
          </table>
          <p><b>Fica com o consignatário após o acerto:</b> {d.consign.left} pacote(s).{" "}
            <b>Pagamento:</b> {d.terms.payment ?? (d.consign.due ? `vencimento em ${br(d.consign.due)}` : "—")}.</p>
        </>
      )}

      {d.kind === "pedido" && (
        <dl className="doc-terms">
          {d.terms.payment && <><dt>Pagamento</dt><dd>{d.terms.payment}</dd></>}
          {d.terms.delivery && <><dt>Entrega</dt><dd>{d.terms.delivery}</dd></>}
          {d.terms.freight && <><dt>Frete</dt><dd>{d.terms.freight}</dd></>}
          {d.terms.validity && <><dt>Validade</dt><dd>{d.terms.validity}</dd></>}
          {d.seller && <><dt>Vendedor</dt><dd>{d.seller}</dd></>}
          <dt>Faturamento</dt><dd>Nota fiscal eletrônica emitida na saída da mercadoria{d.emitter.regime ? `. Empresa optante pelo ${d.emitter.regime}` : ""}. Produto: estatueta colecionável decorativa (NCM 3926.40.00), não destinada a menores de 14 anos.</dd>
        </dl>
      )}
      {d.kind === "pedido" && d.lines.some((l) => l.bonus) && (
        <p className="doc-notes"><b>Bonificação:</b> {d.lines.filter((l) => l.bonus).map((l) => `${l.qty} × ${l.name}`).join(", ")}, sem custo, enviada junto com o pedido
          (segue com nota de remessa em bonificação).</p>
      )}
      {d.kind === "romaneio" && d.consign && (
        <p className="doc-muted">Mercadoria em consignação conforme o termo assinado. Preço por pacote {brl(d.consign.packPrice)}; acerto {d.consign.rule.toLowerCase()}.
          Confira as quantidades no recebimento.</p>
      )}
      {d.terms.notes && <p className="doc-notes"><b>Observações:</b> {d.terms.notes}</p>}
    </article>
  );
}
