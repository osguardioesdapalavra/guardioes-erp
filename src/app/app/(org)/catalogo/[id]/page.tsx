import Link from "next/link";
import { notFound } from "next/navigation";
import { archiveItemAction, componentsAction, updateItemAction } from "@/app/actions/inventory";
import { ActionForm, Submit } from "@/app/ui/forms";
import { NoAccess } from "@/app/ui/no-access";
import { getItem, itemOptions } from "@/server/modules/catalog/catalog";
import { can, runAs } from "@/server/modules/access/context";
import { isDomainError } from "@/server/lib/errors";
import { formatBRL, parseMoney } from "@/server/lib/money";
import { formatQty } from "@/server/lib/qty";
import { requireTenant } from "@/server/web/session";
import { ItemFields, KIND_LABEL } from "../item-form";

const MOV: Record<string, string> = {
  entrada: "Entrada", saida: "Saída", ajuste: "Ajuste", transferencia: "Transferência", inventario: "Inventário", consumo_reserva: "Baixa de reserva",
};

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const t = await requireTenant();
  if (!can(t, "catalog.read")) return <NoAccess />;
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const d = await getItem(t, id).catch((e) => { if (isDomainError(e) && e.code === "not_found") notFound(); throw e; });
  const { item: i } = d;
  const manage = can(t, "catalog.manage");
  const options = manage ? (await runAs(t, "catalog.read", (tx) => itemOptions(tx))).filter((o) => o.id !== i.id) : [];
  const rows = [...d.components.map((c) => ({ id: c.id, qty: c.qty.replace(/\.?0+$/, "").replace(".", ",") })), { id: "", qty: "" }, { id: "", qty: "" }];
  const fmt = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: t.timezone });
  const totalOnHand = d.balances.reduce((s, b) => s + Number(b.onHand), 0);
  return (
    <>
      <div className="crumbs"><Link href="/app/cadastros">Cadastros</Link> / <Link href="/app/catalogo">Produtos</Link> / {i.sku}</div>
      <div className="page-head">
        <div>
          <h1>{i.name}</h1>
          <p><span className="mono">{i.sku}</span> · {KIND_LABEL[i.kind]}{i.sellable ? " · vendável" : ""}
            {i.price ? ` · ${formatBRL(parseMoney(i.price))}` : ""}{i.archivedAt && <> · <span className="badge warn">Arquivado</span></>}
            {i.kind === "produto" && can(t, "production.read") && <> · <Link href={`/app/producao/fichas#item-${i.id}`}>ficha técnica de impressão</Link></>}</p>
        </div>
        {manage && (
          <ActionForm action={archiveItemAction} className="row" confirm={i.archivedAt ? undefined : "Arquivar este item? Ele some das listas, o histórico fica."}>
            <input type="hidden" name="id" value={i.id} />
            <input type="hidden" name="archived" value={i.archivedAt ? "0" : "1"} />
            <Submit className={i.archivedAt ? "btn btn-ghost btn-sm" : "btn btn-danger btn-sm"} pendingText="…">{i.archivedAt ? "Reativar" : "Arquivar"}</Submit>
          </ActionForm>
        )}
      </div>

      <div className="grid grid-2">
        <section className="card">
          <div className="card-head"><h2>{i.stockTracked ? "Estoque" : "Composição do kit"}</h2>
            {i.stockTracked && can(t, "inventory.move") && <Link className="btn btn-ghost btn-sm" href={`/app/estoque?item=${i.id}`}>Movimentar</Link>}</div>
          {i.stockTracked ? (d.balances.length === 0 ? <p className="muted">Sem saldo ainda. O estoque começa com uma entrada.</p> : (
            <table>
              <thead><tr><th>Unidade</th><th>Físico</th><th>Reservado</th><th>Disponível</th></tr></thead>
              <tbody>{d.balances.map((b) => (
                <tr key={b.unitId}><td>{b.unitName}</td><td>{formatQty(b.onHand, i.unit)}</td><td>{formatQty(b.reserved, i.unit)}</td>
                  <td><b>{formatQty((Number(b.onHand) - Number(b.reserved)).toFixed(3), i.unit)}</b></td></tr>))}</tbody>
            </table>
          )) : <p className="muted">Kits não guardam saldo: ao vender, sai o estoque de cada componente.</p>}
          {i.stockTracked && i.minStock && totalOnHand < Number(i.minStock) && <div className="alert warn" style={{ marginTop: 10 }}>Abaixo do mínimo ({formatQty(i.minStock, i.unit)}).</div>}
          {d.usedIn.length > 0 && <p className="muted small" style={{ marginTop: 10 }}>Usado em: {d.usedIn.map((u) => `${u.sku} (×${formatQty(u.qty)})`).join(", ")}</p>}
        </section>

        <section className="card">
          <div className="card-head"><h2>{i.kind === "kit" ? "Itens do kit" : "Componentes"}</h2></div>
          {d.components.length === 0 && !manage && <p className="muted">Sem componentes.</p>}
          {manage ? (
            <ActionForm action={componentsAction}>
              <input type="hidden" name="id" value={i.id} />
              {rows.map((r, idx) => (
                <div className="row" key={idx}>
                  <label className="sr-only" htmlFor={`c-${idx}`}>Componente {idx + 1}</label>
                  <select id={`c-${idx}`} name="componentId" defaultValue={r.id} style={{ flex: 1, minWidth: 0 }}>
                    <option value="">—</option>
                    {options.map((o) => <option key={o.id} value={o.id}>{o.sku} · {o.name}</option>)}
                  </select>
                  <label className="sr-only" htmlFor={`q-${idx}`}>Quantidade</label>
                  <input id={`q-${idx}`} name="componentQty" defaultValue={r.qty} inputMode="decimal" placeholder="qtd" style={{ width: 90 }} />
                </div>
              ))}
              <div><Submit className="btn btn-ghost btn-sm">Salvar composição</Submit></div>
              <p className="muted small">Deixe a linha em branco para remover. Para mais linhas, salve e reabra.</p>
            </ActionForm>
          ) : (
            <ul>{d.components.map((c) => <li key={c.id}>{c.sku} · {c.name} × {formatQty(c.qty, c.unit)}</li>)}</ul>
          )}
        </section>
      </div>

      {i.stockTracked && (
        <section className="card">
          <div className="card-head"><h2>Últimas movimentações</h2></div>
          {d.movements.length === 0 ? <p className="muted">Nenhuma ainda.</p> : (
            <div className="table-wrap"><table>
              <thead><tr><th>Quando</th><th>Tipo</th><th>Unidade</th><th>Quantidade</th><th>Saldo depois</th><th>Motivo</th></tr></thead>
              <tbody>{d.movements.map(({ m, unitName }) => (
                <tr key={m.id}><td className="small">{fmt.format(m.at)}</td><td>{MOV[m.kind]}</td><td>{unitName}</td>
                  <td className="mono">{Number(m.qty) > 0 ? "+" : ""}{formatQty(m.qty, i.unit)}</td><td className="mono">{formatQty(m.balanceAfter, i.unit)}</td>
                  <td className="small">{m.reason}{m.refType && <span className="sub">{m.refType} {m.refId}</span>}</td></tr>))}</tbody>
            </table></div>
          )}
        </section>
      )}

      <section className="card">
        <div className="card-head"><h2>Dados do item</h2></div>
        {manage ? (
          <ActionForm action={updateItemAction}>
            <input type="hidden" name="id" value={i.id} />
            <ItemFields i={i} />
            <div><Submit>Salvar item</Submit></div>
          </ActionForm>
        ) : (
          <dl className="grid grid-2">{Object.entries(i.attributes ?? {}).map(([k, v]) => (
            <div key={k}><dt className="muted small">{k}</dt><dd>{String(v)}</dd></div>))}</dl>
        )}
      </section>
    </>
  );
}
