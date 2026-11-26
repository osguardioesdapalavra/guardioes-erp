import Link from "next/link";
import { formatBRL } from "@/server/lib/money";
import { unitCostLabel } from "@/server/lib/cost";
import { countAction, moveAction, reservationAction, transferAction } from "@/app/actions/inventory";
import { ActionForm, Field, SelectField, Submit } from "@/app/ui/forms";
import { NoAccess } from "@/app/ui/no-access";
import { Modal } from "@/app/ui/modal";
import { listActiveReservations, listBalances, listMovements, stockItemOptions, unitOptions } from "@/server/modules/inventory/inventory";
import { can } from "@/server/modules/access/context";
import { formatQty } from "@/server/lib/qty";
import { requireTenant } from "@/server/web/session";

export const metadata = { title: "Estoque" };

/** Movimento com origem conhecida vira link (no lugar do código longo da origem). */
const refLink = (type: string | null, id: string | null) => {
  if (!type || !id || !/^[0-9a-f-]{36}$/.test(id)) return null;
  return ({ pedido: `/app/pedidos/${id}`, compra: `/app/compras/${id}`, consignado: `/app/consignado/${id}` } as Record<string, string>)[type] ?? null;
};

const MOV: Record<string, string> = {
  entrada: "Entrada", saida: "Saída", ajuste: "Ajuste", transferencia: "Transferência", inventario: "Inventário", consumo_reserva: "Baixa de reserva",
};

export default async function Page({ searchParams }: { searchParams: Promise<{ unidade?: string; baixo?: string; item?: string; antes?: string }> }) {
  const t = await requireTenant();
  if (!can(t, "inventory.read")) return <NoAccess />;
  const sp = await searchParams;
  const unitId = /^[0-9a-f-]{36}$/.test(sp.unidade ?? "") ? sp.unidade : undefined;   // tudo em paralelo
  const before = sp.antes && /^\d+$/.test(sp.antes) ? Number(sp.antes) : undefined;
  const [unitsList, balances, itemsList, reservations, movs] = await Promise.all([
    unitOptions(t), listBalances(t, { unitId, onlyLow: sp.baixo === "1" }), stockItemOptions(t), listActiveReservations(t),
    listMovements(t, { before, limit: 30 }),
  ]);
  const canMove = can(t, "inventory.move"), canAdjust = can(t, "inventory.adjust");
  const itemOpts = [{ value: "", label: "Escolha o item" }, ...itemsList.map((i) => ({ value: i.id, label: `${i.sku} · ${i.name} (${i.unit})` }))];
  const unitOpts = unitsList.map((u) => ({ value: u.id, label: u.name }));
  const fmt = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: t.timezone });
  const qs = (p: Record<string, string | undefined>) => {
    const u = new URLSearchParams(Object.entries({ unidade: unitId, baixo: sp.baixo, ...p }).filter(([, v]) => v) as [string, string][]);
    return `/app/estoque${u.size ? `?${u}` : ""}`;
  };
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Estoque</h1>
          <p>Saldo por unidade. Todo número aqui vem de um movimento registrado; correção é sempre um novo movimento.</p>
        </div>
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          {(canMove || canAdjust) && itemsList.length > 0 && unitsList.length > 0 && (
            <Modal trigger="Movimentar" triggerClass="btn btn-primary" title="Movimentar estoque">
            <ActionForm action={moveAction} resetOnOk>
              <SelectField name="itemId" label="Item" options={itemOpts} defaultValue={sp.item ?? ""} />
              <div className="grid grid-2">
                <SelectField name="unitId" label="Unidade" options={unitOpts} />
                <SelectField name="kind" label="Tipo" options={[
                  ...(canMove ? [{ value: "entrada", label: "Entrada" }, { value: "saida", label: "Saída" }] : []),
                  ...(canAdjust ? [{ value: "ajuste", label: "Ajuste (+/−)" }] : [])]} />
              </div>
              <div className="grid grid-2">
                <Field name="qty" label="Quantidade" inputMode="decimal" required help="No ajuste, use − para tirar." />
                <Field name="unitCost" label="Custo unit. (entrada)" inputMode="decimal" />
              </div>
              <Field name="reason" label="Motivo" required placeholder="Ex.: compra de 2 rolos, NF 123" />
              <div className="grid grid-2">
                <Field name="refType" label="Origem (opcional)" placeholder="compra, pedido…" />
                <Field name="refId" label="Nº da origem" />
              </div>
              <div><Submit>Registrar</Submit></div>
            </ActionForm>
            </Modal>
          )}
          {canMove && unitsList.length > 1 && itemsList.length > 0 && (
            <Modal trigger="Transferir" triggerClass="btn btn-ghost" title="Transferir entre unidades">
              <ActionForm action={transferAction} resetOnOk>
                <SelectField name="itemId" label="Item" options={itemOpts} defaultValue={sp.item ?? ""} />
                <div className="grid grid-2">
                  <SelectField name="fromUnitId" label="De" options={unitOpts} />
                  <SelectField name="toUnitId" label="Para" options={unitOpts} defaultValue={unitOpts[1]?.value} />
                </div>
                <Field name="qty" label="Quantidade" inputMode="decimal" required />
                <Field name="reason" label="Motivo" required />
                <div><Submit>Transferir</Submit></div>
              </ActionForm>
            </Modal>
          )}
          {canAdjust && itemsList.length > 0 && (
            <Modal trigger="Contar um item" triggerClass="btn btn-ghost" title="Inventário de um item">
              <ActionForm action={countAction} resetOnOk>
                <SelectField name="itemId" label="Item" options={itemOpts} defaultValue={sp.item ?? ""} />
                <SelectField name="unitId" label="Unidade" options={unitOpts} />
                <Field name="counted" label="Quantidade contada" inputMode="decimal" required help="Filamento: pese o rolo e desconte o carretel." />
                <Field name="reason" label="Observação" required placeholder="Ex.: contagem de fim de mês" />
                <div><Submit>Registrar contagem</Submit></div>
              </ActionForm>
            </Modal>
          )}
          <Link className="btn btn-accent" href="/app/estoque/contagem">Contagem em lote</Link>
        </div>
      </div>

      {unitsList.length === 0 ? (
        <div className="empty"><h3>Nenhuma unidade cadastrada</h3><p>Cadastre um ateliê ou depósito em Empresas e unidades.</p></div>
      ) : itemsList.length === 0 ? (
        <div className="empty"><h3>Nenhum item com estoque</h3><p>Cadastre filamentos, embalagens e produtos no Catálogo.</p>
          <Link className="btn btn-accent" href="/app/catalogo">Ir para o Catálogo</Link></div>
      ) : null}

      <section className="card">
        <div className="card-head">
          <h2>Saldos</h2>
          <div className="row">
            <Link className={`btn btn-sm ${!unitId ? "btn-primary" : "btn-ghost"}`} href={qs({ unidade: undefined })}>Todas</Link>
            {unitsList.map((u) => <Link key={u.id} className={`btn btn-sm ${unitId === u.id ? "btn-primary" : "btn-ghost"}`} href={qs({ unidade: u.id })}>{u.name}</Link>)}
            <Link className={`btn btn-sm ${sp.baixo === "1" ? "btn-primary" : "btn-ghost"}`} href={qs({ baixo: sp.baixo === "1" ? undefined : "1" })}>Só abaixo do mínimo</Link>
          </div>
        </div>
        {balances.length === 0 ? <p className="muted">Sem saldos {sp.baixo === "1" ? "abaixo do mínimo" : "ainda: registre a primeira entrada"}.</p> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Item</th><th>Unidade</th><th>Físico</th><th>Reservado</th><th>Disponível</th><th>Custo médio</th><th>Valor</th></tr></thead>
            <tbody>{balances.map((b) => (
              <tr key={`${b.itemId}-${b.unitId}`}>
                <td><Link href={`/app/catalogo/${b.itemId}`}><b>{b.sku}</b></Link><span className="sub">{b.name}</span></td>
                <td>{b.unitName}</td><td>{formatQty(b.onHand, b.unit)}</td><td>{formatQty(b.reserved, b.unit)}</td>
                <td><b>{formatQty(b.available, b.unit)}</b>{b.low && <> <span className="badge warn">baixo</span></>}</td>
                <td className="money">{unitCostLabel(b.avgCost, b.unit)}</td>
                <td className="money">{b.value === null ? "—" : formatBRL(b.value)}</td>
              </tr>))}</tbody>
            <tfoot><tr><td colSpan={6}><b>Valor em estoque</b><span className="sub">físico × custo médio; itens sem custo ficam de fora</span></td>
              <td className="money"><b>{formatBRL(balances.reduce((a, b) => a + (b.value ?? 0n), 0n))}</b></td></tr></tfoot>
          </table></div>
        )}
      </section>

      {reservations.length > 0 && (
        <section className="card">
          <div className="card-head"><h2>Reservas ativas</h2></div>
          <div className="table-wrap"><table>
            <thead><tr><th>Item</th><th>Unidade</th><th>Qtd</th><th>Origem</th>{canMove && <th aria-label="Ações" />}</tr></thead>
            <tbody>{reservations.map(({ r, sku, unit, unitName }) => (
              <tr key={r.id}><td className="mono">{sku}</td><td>{unitName}</td><td>{formatQty(r.qty, unit)}</td><td>{r.refType} {r.refId}</td>
                {canMove && <td style={{ textAlign: "right" }}>
                  <ActionForm action={reservationAction} className="row" style={{ justifyContent: "flex-end" }}>
                    <input type="hidden" name="id" value={r.id} />
                    <button className="btn btn-ghost btn-sm" name="op" value="consumir">Dar baixa</button>
                    <button className="btn btn-ghost btn-sm" name="op" value="liberar">Liberar</button>
                  </ActionForm></td>}
              </tr>))}</tbody>
          </table></div>
        </section>
      )}

      <section className="card">
        <div className="card-head"><h2>Movimentações</h2></div>
        {movs.rows.length === 0 ? <p className="muted">Nenhuma ainda.</p> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Quando</th><th>Item</th><th>Tipo</th><th>Unidade</th><th>Qtd</th><th>Saldo depois</th><th>Motivo</th></tr></thead>
            <tbody>{movs.rows.map(({ m, sku, unit, unitName }) => (
              <tr key={m.id}><td className="small">{fmt.format(m.at)}</td><td className="mono">{sku}</td><td>{MOV[m.kind]}</td><td>{unitName}</td>
                <td className="mono">{Number(m.qty) > 0 ? "+" : ""}{formatQty(m.qty, unit)}</td><td className="mono">{formatQty(m.balanceAfter, unit)}</td>
                <td className="small">{refLink(m.refType, m.refId) ? <Link href={refLink(m.refType, m.refId)!}>{m.reason}</Link> : m.reason}</td></tr>))}</tbody>
          </table></div>
        )}
        <div className="row" style={{ marginTop: 10 }}>
          {before && <Link className="btn btn-ghost btn-sm" href={qs({ antes: undefined })}>Mais recentes</Link>}
          {movs.nextCursor && <Link className="btn btn-ghost btn-sm" href={qs({ antes: String(movs.nextCursor) })}>Mais antigas</Link>}
        </div>
      </section>
    </>
  );
}
