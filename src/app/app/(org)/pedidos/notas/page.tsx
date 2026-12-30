import Link from "next/link";
import { importNotesAction, linkNoteAction, noOrderAction } from "@/app/actions/sale-invoices";
import { ActionForm, Submit } from "@/app/ui/forms";
import { NoAccess } from "@/app/ui/no-access";
import { SearchSelect } from "@/app/ui/search-select";
import { formatBRL, parseMoney } from "@/server/lib/money";
import { can } from "@/server/modules/access/context";
import { formatOrderNumber } from "@/server/modules/sales/format";
import { saleInvoicesBoard } from "@/server/modules/sales/sale-invoices";
import { requireTenant } from "@/server/web/session";
import { NotesImport } from "./notes-import";

export const metadata = { title: "Notas fiscais · Pedidos" };
const br = (iso: string) => iso.split("-").reverse().join("/");
const brl = (v: string) => formatBRL(parseMoney(v));
const docFmt = (d: string | null) => !d ? "" : d.length === 14 ? d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5")
  : d.length === 11 ? d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4") : d;
const CH: Record<string, string> = { site: "Site", mercado_livre: "Mercado Livre", revenda: "Revenda", manual: "Venda direta", ponto_venda: "Ponto de venda" };

/** Notas fiscais de venda (XML do Base): importar, ver a ligação com os pedidos e o que ainda está sem nota. */
export default async function Page() {
  const t = await requireTenant();
  if (!can(t, "sales.read")) return <NoAccess />;
  const b = await saleInvoicesBoard(t);
  const manage = can(t, "sales.manage");
  // para cada nota, primeiro os pedidos do mesmo CPF/CNPJ e mesmo valor, depois mesmo valor, depois o resto
  const optsFor = (doc: string | null, total: string) => {
    const score = (o: (typeof b.missing)[number]) => (o.doc && o.doc === doc ? 2 : 0) + (parseMoney(o.total) === parseMoney(total) ? 1 : 0);
    return [...b.missing].sort((x, y) => score(y) - score(x) || y.number - x.number).map((o) => ({ value: o.id,
      label: `${score(o) === 3 ? "★ " : ""}${formatOrderNumber(o.number)} · ${brl(o.total)} · ${o.customer ?? "—"}`,
      hint: `${CH[o.channel] ?? o.channel} · ${br(o.day)}` }));
  };

  return (
    <>
      <div className="page-head">
        <div><h1>Notas fiscais</h1><p>As notas emitidas no Base entram pelo XML e se ligam sozinhas aos pedidos (mesmo CPF/CNPJ e mesmo valor).</p></div>
        <Link className="btn btn-ghost" href="/app/pedidos">← Pedidos</Link>
      </div>

      {manage && <NotesImport action={importNotesAction} />}

      {b.unlinked.length > 0 && (
        <section className="card" style={{ marginTop: 16 }}>
          <div className="card-head"><h2>Notas sem pedido ({b.unlinked.length})</h2>
            <span className="muted small">não deu para ter certeza de qual pedido é: escolha você (★ = mesmo CPF/CNPJ e mesmo valor)</span></div>
          <div className="note-rows">{b.unlinked.map((n) => (
            <div key={n.id} className="note-row">
              <div className="note-id"><b>NF {n.number}</b><div className="muted small">{br(n.issued)}</div></div>
              <div className="note-who">{n.dest_name ?? "—"}<div className="muted small">{docFmt(n.dest_doc)}</div></div>
              <div className="money note-val">{brl(n.total)}</div>
              {manage && (
                <div className="row note-act" style={{ gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                  <ActionForm action={linkNoteAction} inline>
                    <input type="hidden" name="invoiceId" value={n.id} />
                    <div className="row" style={{ gap: 6, flexWrap: "nowrap" }}>
                      <SearchSelect name="orderId" options={optsFor(n.dest_doc, n.total)} required ariaLabel={`Pedido da NF ${n.number}`}
                        placeholder="Pedido, cliente ou valor…" style={{ minWidth: 300 }} />
                      <Submit className="btn btn-sm" pendingText="Ligando…">Ligar</Submit>
                    </div>
                  </ActionForm>
                  <ActionForm action={noOrderAction} inline confirm={`A NF ${n.number} não é de nenhum pedido (teste ou nota avulsa)?`}>
                    <input type="hidden" name="invoiceId" value={n.id} /><input type="hidden" name="noOrder" value="1" />
                    <Submit className="btn btn-ghost btn-sm" pendingText="…">Não é de pedido</Submit>
                  </ActionForm>
                </div>)}
            </div>))}
          </div>
        </section>
      )}

      <section className="card" style={{ marginTop: 16 }}>
        <div className="card-head"><h2>Pedidos sem nota ({b.missing.length})</h2><span className="muted small">últimos 120 dias, sem cortesia e consignado</span></div>
        {b.missing.length === 0 ? <p className="muted">Todos os pedidos têm nota.</p> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Pedido</th><th>Cliente</th><th>Canal</th><th>Data</th><th>Valor</th></tr></thead>
            <tbody>{b.missing.map((o) => (
              <tr key={o.id}><td><Link href={`/app/pedidos/${o.id}`}>{formatOrderNumber(o.number)}</Link></td>
                <td>{o.customer ?? "—"}<div className="muted small">{docFmt(o.doc)}</div></td>
                <td>{CH[o.channel] ?? o.channel}{o.modality === "faturada" ? " · faturado" : ""}</td><td>{br(o.day)}</td><td className="money">{brl(o.total)}</td></tr>))}</tbody>
          </table></div>
        )}
      </section>

      <section className="card" style={{ marginTop: 16 }}>
        <div className="card-head"><h2>Notas importadas ({b.notes.length})</h2></div>
        {b.notes.length === 0 ? <p className="muted">Nenhuma nota ainda. Importe o zip do Base acima.</p> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Nota</th><th>Cliente</th><th>Valor</th><th>Pedido</th><th></th></tr></thead>
            <tbody>{b.notes.map((n) => (
              <tr key={n.id}>
                <td className="nowrap"><b>NF {n.number}</b>{n.canceled && <span className="badge danger" style={{ marginLeft: 6 }}>cancelada</span>}<div className="muted small">{br(n.issued)}</div></td>
                <td>{n.dest_name ?? "—"}<div className="muted small">{docFmt(n.dest_doc)}</div></td>
                <td className="money">{brl(n.total)}</td>
                <td>{n.order_id ? <><Link href={`/app/pedidos/${n.order_id}`}>{formatOrderNumber(Number(n.order_number))}</Link>
                  <div className="muted small">{n.link_kind === "manual" ? "ligada à mão" : "ligada sozinha"}</div></> : <span className="muted">{n.no_order ? "não é de pedido" : "sem pedido"}</span>}</td>
                <td className="nowrap" style={{ textAlign: "right" }}>
                  <a className="btn btn-ghost btn-sm" href={`/api/v1/notas/${n.id}`}>XML</a>
                  {manage && n.no_order && (
                    <ActionForm action={noOrderAction} inline>
                      <input type="hidden" name="invoiceId" value={n.id} /><input type="hidden" name="noOrder" value="0" />
                      <Submit className="btn btn-ghost btn-sm" pendingText="…">desfazer</Submit>
                    </ActionForm>)}
                  {manage && n.order_id && (
                    <ActionForm action={linkNoteAction} inline confirm={`Desligar a NF ${n.number} do pedido?`}>
                      <input type="hidden" name="invoiceId" value={n.id} /><input type="hidden" name="orderId" value="" />
                      <Submit className="btn btn-ghost btn-sm" pendingText="…">desligar</Submit>
                    </ActionForm>)}
                </td>
              </tr>))}</tbody>
          </table></div>
        )}
      </section>
    </>
  );
}
