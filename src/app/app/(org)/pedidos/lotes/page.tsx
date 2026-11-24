import Link from "next/link";
import { createLotAction, updateLotAction } from "@/app/actions/sales";
import { ActionForm, Field, Submit } from "@/app/ui/forms";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { listLots } from "@/server/modules/sales/orders";
import { requireTenant } from "@/server/web/session";

export const metadata = { title: "Lotes de pré-venda" };

export default async function Page() {
  const t = await requireTenant();
  if (!can(t, "sales.read")) return <NoAccess />;
  const lots = await listLots(t);
  const manage = can(t, "sales.manage");
  return (
    <>
      <div className="crumbs"><Link href="/app/pedidos">Pedidos</Link> / Lotes de pré-venda</div>
      <div className="page-head">
        <div>
          <h1>Lotes de pré-venda</h1>
          <p>Cada lote tem uma capacidade em pedidos pagos. Quando enche, não entra pedido novo e o pagamento só é aceito com marcação explícita.</p>
        </div>
      </div>

      <div className="grid grid-2">
        {manage && (
          <section className="card">
            <div className="card-head"><h2>Novo lote</h2></div>
            <ActionForm action={createLotAction} resetOnOk>
              <Field name="name" label="Nome" required placeholder="Ex.: Lote Fundador" />
              <Field name="capacity" label="Capacidade (pedidos pagos)" inputMode="numeric" required defaultValue="200" />
              <div className="grid grid-2">
                <Field name="opensOn" label="Abre em" type="date" />
                <Field name="closesOn" label="Fecha em" type="date" />
                <Field name="shipsOn" label="Envio previsto" type="date" help="Promessa de despacho dos pedidos do lote." />
              </div>
              <Field name="notes" label="Observação" />
              <div><Submit>Criar lote</Submit></div>
            </ActionForm>
          </section>
        )}

        {lots.length === 0 && <div className="empty"><h3>Nenhum lote</h3><p>Crie o lote da pré-venda (ex.: 200 pedidos, 25/10 a 30/11).</p></div>}
        {lots.map((l) => (
          <section className="card" key={l.id}>
            <div className="card-head">
              <h2>{l.name}</h2>
              {l.closedAt ? <span className="badge">Encerrado</span> : l.paid >= l.capacity ? <span className="badge warn">Esgotado</span> : <span className="badge ok">Aberto</span>}
            </div>
            <p className="muted small">{l.paid} de {l.capacity} pagos · {l.open} aguardando pagamento · {l.shipsOn ? `envio previsto ${l.shipsOn.split("-").reverse().join("/")} · ` : "sem data de envio · "}<Link href={`/app/pedidos?lote=${l.id}`}>ver pedidos</Link></p>
            <progress value={l.paid} max={l.capacity} style={{ width: "100%" }} aria-label={`Ocupação do ${l.name}`} />
            {manage && (
              <ActionForm action={updateLotAction}>
                <input type="hidden" name="id" value={l.id} />
                <div className="grid grid-2">
                  <Field name="name" label="Nome" required defaultValue={l.name} />
                  <Field name="capacity" label="Capacidade" inputMode="numeric" required defaultValue={String(l.capacity)} />
                </div>
                <div className="grid grid-2">
                  <Field name="opensOn" label="Abre em" type="date" defaultValue={l.opensOn ?? ""} />
                  <Field name="closesOn" label="Fecha em" type="date" defaultValue={l.closesOn ?? ""} />
                  <Field name="shipsOn" label="Envio previsto" type="date" defaultValue={l.shipsOn ?? ""} />
                </div>
                <Field name="notes" label="Observação" defaultValue={l.notes ?? ""} />
                <label className="check"><input type="checkbox" name="closed" defaultChecked={!!l.closedAt} /> Encerrado (não aceita pedidos novos)</label>
                <div><Submit className="btn btn-ghost">Salvar</Submit></div>
              </ActionForm>
            )}
          </section>
        ))}
      </div>
    </>
  );
}

