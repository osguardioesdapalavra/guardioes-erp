import Link from "next/link";
import { cancelPurchaseAction, discardPurchaseAction, mapLinesAction } from "@/app/actions/purchasing";
import { ActionForm, Field, Submit } from "@/app/ui/forms";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { formatCost, unitCostLabel } from "@/server/lib/cost";
import { formatBRL, parseMoney } from "@/server/lib/money";
import { PAY_CATEGORIES } from "@/server/modules/finance/finance";
import { getPurchase, purchaseFormOptions } from "@/server/modules/purchasing/purchasing";
import { requireTenant } from "@/server/web/session";
import { CreateItemsDialog } from "./create-items-dialog";
import { PayMode } from "./pay-mode";

export const metadata = { title: "Nota de compra" };

const STATUS = { rascunho: ["Rascunho", "warn"], lancada: ["Lançada", "ok"], cancelada: ["Cancelada", "danger"] } as const;
const brl = (v: string) => formatBRL(parseMoney(v));
const qtyLabel = (v: string) => Number(v).toLocaleString("pt-BR", { maximumFractionDigits: 4 });

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const t = await requireTenant();
  if (!can(t, "purchasing.read")) return <NoAccess />;
  const { id } = await params;
  const [d, opt] = await Promise.all([getPurchase(t, id), purchaseFormOptions(t)]);
  const { purchase: p, supplier, lines } = d;
  const draft = p.status === "rascunho";
  const manage = can(t, "purchasing.manage");
  const unlinked = lines.filter((x) => x.l.treatment === "estoque" && !x.l.itemId);
  const today = new Date().toLocaleDateString("en-CA", { timeZone: t.timezone });
  const fmt = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: t.timezone });
  return (
    <>
      <div className="crumbs"><Link href="/app/compras">Compras</Link> / {p.number ? `NF ${p.number}` : "Sem nota"}</div>
      <div className="page-head">
        <div>
          <h1>{p.number ? `NF ${p.number}${p.series ? `-${p.series}` : ""}` : "Compra sem nota"} · {supplier.name}</h1>
          <p>{p.issuedOn ? `Emitida em ${p.issuedOn.split("-").reverse().join("/")} · ` : ""}Recebe em {d.unit?.name ?? "—"}
            {p.source === "xml" ? " · importada do XML" : ""}</p>
        </div>
        <span className={`badge ${STATUS[p.status][1]}`}>{STATUS[p.status][0]}</span>
      </div>

      <div className="grid grid-4">
        <div className="stat"><div className="label">Produtos</div><div className="value money">{brl(p.productsTotal)}</div></div>
        <div className="stat"><div className="label">Frete + seguro</div><div className="value money">{formatBRL(parseMoney(p.freight) + parseMoney(p.insurance))}</div>
          {d.freightDocs.length > 0 && <div className="hint">{d.freightDocs.map((f) => `CT-e ${f.carrier ?? ""} ${brl(f.value)}`).join(" · ")}</div>}</div>
        <div className="stat"><div className="label">Impostos e outras</div>
          <div className="value money">{brl(p.otherCosts)}</div>
          {parseMoney(p.discount) > 0n && <div className="hint">Desconto −{brl(p.discount)}</div>}</div>
        <div className="stat"><div className="label">Total da nota</div><div className="value money">{brl(p.total)}</div></div>
      </div>

      {draft && unlinked.length > 0 && (
        <div className="alert warn" style={{ marginTop: 16 }}>
          {unlinked.length} linha(s) ainda sem item do catálogo. Ligue cada uma a um item (ou marque como equipamento ou despesa) para poder lançar.
        </div>
      )}

      <section className="card" style={{ marginTop: 16 }}>
        <div className="card-head"><h2>Itens e custo de entrada</h2></div>
        <p className="muted small">Frete, impostos e desconto são divididos pelo valor de cada linha. “Fator” converte a unidade da nota para a do estoque
          (ex.: rolo de 1 kg → 1000 g).</p>
        {draft && manage ? (
          <ActionForm action={mapLinesAction} key={lines.map((x) => `${x.l.treatment}:${x.l.itemId ?? ""}:${x.l.factor}`).join("|")}>
            <input type="hidden" name="id" value={p.id} />
            <div className="table-wrap"><table>
              <thead><tr><th>#</th><th>Na nota</th><th>Tipo</th><th>Item do catálogo</th><th style={{ width: 100 }}>Fator</th><th>Valor com rateio</th></tr></thead>
              <tbody>{lines.map(({ l }) => (
                <tr key={l.id}>
                  <td>{l.lineNo}<input type="hidden" name="lineNo" value={l.lineNo} /></td>
                  <td><b>{l.description}</b><span className="sub">{qtyLabel(l.qty)} {l.purchaseUnit ?? "un"} × {formatCost(l.unitPrice, 4)}
                    {l.supplierCode ? ` · cód. ${l.supplierCode}` : ""}</span></td>
                  <td><label className="sr-only" htmlFor={`t-${l.lineNo}`}>Tipo da linha {l.lineNo}</label>
                    <select id={`t-${l.lineNo}`} name="lineTreatment" defaultValue={l.treatment} style={{ minWidth: 110 }}>
                      <option value="estoque">Estoque</option><option value="equipamento">Equipamento</option><option value="despesa">Despesa</option></select></td>
                  <td><label className="sr-only" htmlFor={`i-${l.lineNo}`}>Item da linha {l.lineNo}</label>
                    <select id={`i-${l.lineNo}`} name="lineItem" defaultValue={l.itemId ?? d.linkInfo[l.lineNo]?.itemId ?? ""}>
                      <option value="">—</option>
                      {opt.items.map((o) => <option key={o.id} value={o.id}>{o.sku} · {o.name} ({o.unit})</option>)}
                    </select>
                    {d.linkInfo[l.lineNo]?.by === "codigo" && <span className="sub">já conhecido deste fornecedor</span>}
                    {d.linkInfo[l.lineNo]?.by === "nome" && <span className="badge warn" style={{ marginTop: 4 }}>mesmo produto (marca, linha e cor) · confira</span>}
                    {d.linkInfo[l.lineNo]?.by === "sugestao" && <span className="badge warn" style={{ marginTop: 4 }}>sugestão parecida · confira</span>}
                    {!l.itemId && !d.linkInfo[l.lineNo] && <span className="sub">nenhum item igual (marca, linha e cor) no catálogo: é item novo</span>}</td>
                  <td><label className="sr-only" htmlFor={`f-${l.lineNo}`}>Fator da linha {l.lineNo}</label>
                    <input id={`f-${l.lineNo}`} name="lineFactor" inputMode="decimal" defaultValue={Number(l.factor).toString()} /></td>
                  <td className="money">{brl(l.landedTotal)}</td>
                </tr>))}</tbody>
            </table></div>
            {d.plan.length > 0 && (
              <div style={{ marginTop: 16 }}>
                <h3 style={{ margin: "0 0 4px" }}>Como foi pago</h3>
                <p className="muted small" style={{ marginTop: 0 }}>{p.paymentHint ? `Na nota: ${p.paymentHint}. ` : ""}
                  Equipamento (impressora, secador) não entra no estoque: vira patrimônio na categoria Equipamentos.</p>
                <PayMode cards={d.cards} purchasedOn={p.issuedOn && p.issuedOn <= today ? p.issuedOn : today} total={p.total}>
                <p className="muted small" style={{ marginTop: 0 }}>
                  {p.installments?.length ? "Parcelas lidas da nota. " : ""}Ligue “Foi paga” no que já saiu da conta. O resto fica no A pagar com o vencimento.
                  A categoria diz onde a conta entra no Financeiro.</p>
                <div className="table-wrap"><table>
                  <thead><tr><th>Parcela</th><th>Valor</th><th>Vencimento</th><th>Foi paga?</th><th>Pago em</th><th>Conta</th><th>Categoria</th></tr></thead>
                  <tbody>{d.plan.map((x) => (
                    <tr key={x.key}>
                      <td><input type="hidden" name="parcelKey" value={x.key} />{x.label}<span className="sub">{x.counterparty}</span></td>
                      <td className="money">{formatBRL(x.amount)}</td>
                      <td><input type="date" name={`due_${x.key}`} defaultValue={x.dueOn} aria-label={`Vencimento de ${x.label}`} style={{ width: 150 }} /></td>
                      <td><input type="checkbox" name={`paid_${x.key}`} defaultChecked={x.suggestPaid} aria-label={`${x.label} já paga`} /></td>
                      <td><input type="date" name={`paidOn_${x.key}`} defaultValue={x.dueOn <= today ? x.dueOn : today} max={today} aria-label={`Data do pagamento de ${x.label}`} style={{ width: 150 }} /></td>
                      <td><select name={`acc_${x.key}`} aria-label={`Conta de ${x.label}`} defaultValue={d.accounts.find((a) => a.kind === "banco")?.id}>
                        {d.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></td>
                      <td><select name={`cat_${x.key}`} aria-label={`Categoria de ${x.label}`} defaultValue={x.category}>
                        {[...new Set([x.category, ...PAY_CATEGORIES])].map((c) => <option key={c} value={c}>{c}</option>)}</select></td>
                    </tr>))}</tbody>
                </table></div>
                <div className="row" style={{ marginTop: 10, gap: 10, flexWrap: "wrap", alignItems: "flex-end" }}>
                  <div className="field" style={{ margin: 0 }}><label htmlFor="splitCount">Parcelar em</label>
                    <input id="splitCount" name="splitCount" inputMode="numeric" defaultValue={String(p.installments?.length || 1)} style={{ width: 80 }} /></div>
                  <div className="field" style={{ margin: 0 }}><label htmlFor="splitFirst">1º vencimento</label>
                    <input id="splitFirst" name="splitFirst" type="date" defaultValue={p.installments?.[0]?.dueOn ?? p.issuedOn ?? today} /></div>
                  <div className="field" style={{ margin: 0 }}><label htmlFor="splitEvery">A cada (dias)</label>
                    <input id="splitEvery" name="splitEvery" inputMode="numeric" defaultValue="30" style={{ width: 80 }} /></div>
                  <button type="submit" name="op" value="parcelar" className="btn btn-ghost btn-sm">Refazer parcelas</button>
                  <span className="muted small">Para compra sem XML ou parcelamento diferente do da nota.</span>
                </div>
                </PayMode>
              </div>
            )}
            <div className="row" style={{ marginTop: 12, flexWrap: "wrap" }}>
              <Submit className="btn btn-ghost">Salvar ligações</Submit>
              {can(t, "inventory.move") && <button type="submit" name="op" value="lancar" className="btn btn-primary">Salvar e lançar no estoque</button>}
            </div>
          </ActionForm>
        ) : (
          <div className="table-wrap"><table>
            <thead><tr><th>#</th><th>Na nota</th><th>Item</th><th>Entrou</th><th>Valor com rateio</th><th>Custo unitário</th></tr></thead>
            <tbody>{lines.map(({ l, sku, itemName, unit }) => (
              <tr key={l.id}>
                <td>{l.lineNo}</td>
                <td>{l.description}<span className="sub">{qtyLabel(l.qty)} {l.purchaseUnit ?? "un"} × {formatCost(l.unitPrice, 4)}</span></td>
                <td>{l.treatment !== "estoque" ? <span className="badge">{l.treatment === "equipamento" ? "Equipamento" : "Despesa"}</span> : sku ? <>{sku} · {itemName}</> : "—"}</td>
                <td>{l.treatment !== "estoque" ? "—" : `${qtyLabel(l.stockQty)} ${unit ?? ""}`}</td>
                <td className="money">{brl(l.landedTotal)}</td>
                <td className="money">{l.treatment !== "estoque" ? "—" : unitCostLabel(l.landedUnitCost, unit ?? "un")}</td>
              </tr>))}</tbody>
          </table></div>
        )}
      </section>

      {draft && manage && unlinked.length > 0 && can(t, "catalog.manage") && (
        <section className="card" style={{ marginTop: 16 }}>
          <div className="card-head"><h2>Item novo?</h2></div>
          <p className="muted small">Abre uma janela com cada produto sem ligação: você ajusta o nome e o tipo, e o item já fica ligado à nota.</p>
          <CreateItemsDialog purchaseId={p.id} lines={unlinked.map(({ l }) => ({
            lineNo: l.lineNo, description: l.description, suggested: d.suggestedNames[l.lineNo] ?? l.description,
            kind: /filament|\b(pla|petg|abs|tpu|asa)\b/i.test(l.description) ? "materia_prima" as const
              : /sach|saco|caixa|envelope|embalag|fita|etiqueta/i.test(l.description) ? "embalagem" as const : "componente" as const,
          }))} />
        </section>
      )}

      {d.entries.length > 0 && (
        <section className="card" style={{ marginTop: 16 }}>
          <div className="card-head"><h2>Pagamento</h2><Link className="btn btn-ghost btn-sm" href="/app/financeiro?v=pagar">Abrir no financeiro</Link></div>
          <div className="table-wrap"><table>
            <thead><tr><th>Parcela</th><th>Valor</th><th>Vencimento</th><th>Situação</th></tr></thead>
            <tbody>{d.entries.map((e) => (
              <tr key={e.id}><td>{e.description}<span className="sub">{e.counterparty}</span></td><td className="money">{brl(e.amount)}</td>
                <td>{e.dueOn.split("-").reverse().join("/")}</td>
                <td>{e.status === "liquidado" ? <span className="badge ok">Paga em {e.settledOn?.split("-").reverse().join("/")}</span>
                  : e.status === "cancelado" ? <span className="badge danger">Cancelada</span> : <span className="badge warn">A pagar</span>}</td></tr>
            ))}</tbody>
          </table></div>
        </section>
      )}

      <section className="card" style={{ marginTop: 16 }}>
        <div className="card-head"><h2>Histórico</h2></div>
        <ul className="plain">
          <li>Criada {fmt.format(p.createdAt)}{d.createdByName ? ` por ${d.createdByName}` : ""}</li>
          {p.postedAt && <li>Lançada {fmt.format(p.postedAt)}{d.postedByName ? ` por ${d.postedByName}` : ""}</li>}
          {p.canceledAt && <li>Cancelada {fmt.format(p.canceledAt)}{d.canceledByName ? ` por ${d.canceledByName}` : ""}{p.cancelReason ? `: ${p.cancelReason}` : ""}</li>}
          {p.accessKey && <li className="muted small">Chave {p.accessKey}</li>}
          {p.notes && <li>{p.notes}</li>}
        </ul>
        {draft && manage && (
          <ActionForm action={discardPurchaseAction} confirm="Descartar este rascunho?">
            <input type="hidden" name="id" value={p.id} />
            <div><Submit className="btn btn-ghost btn-sm" pendingText="Descartando…">Descartar rascunho</Submit></div>
          </ActionForm>
        )}
        {p.status === "lancada" && can(t, "purchasing.approve") && (
          <ActionForm action={cancelPurchaseAction} confirm="Cancelar a nota tira as quantidades do estoque e refaz o custo médio. Continuar?">
            <input type="hidden" name="id" value={p.id} />
            <div className="row" style={{ alignItems: "end", flexWrap: "wrap" }}>
              <Field name="reason" label="Motivo do cancelamento" required />
              <div><Submit className="btn btn-danger btn-sm" pendingText="Cancelando…">Cancelar nota</Submit></div>
            </div>
          </ActionForm>
        )}
      </section>
    </>
  );
}
