import Link from "next/link";
import { notFound } from "next/navigation";
import { undoBoxesAction } from "@/app/actions/production";
import { ActionForm, Submit } from "@/app/ui/forms";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { BOX_KIND_LABEL, RARITY, type Box } from "@/server/modules/production/box-rule";
import { getBoxAssembly } from "@/server/modules/production/boxes";
import { requireTenant } from "@/server/web/session";
import { PrintButton } from "./print-button";

export const metadata = { title: "Caixas montadas" };
const RAR = { comum: "Comuns", incomum: "Incomuns", raro: "Raros", mitico: "Mítico" } as const;

/** Folha das caixas montadas: total por personagem e caixa por caixa, para imprimir e ticar. */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const t = await requireTenant();
  if (!can(t, "production.read")) return <NoAccess />;
  const { id } = await params;
  const a = await getBoxAssembly(t, id).catch(() => null);
  if (!a) notFound();
  const last = a.firstNo + a.boxCount - 1;
  const boxes = a.plan.boxes as Box[];
  return (
    <>
      <div className="page-head">
        <div><h1>Caixas nº {a.firstNo}{a.boxCount > 1 ? ` a ${last}` : ""}</h1>
          <p>{a.boxCount} caixa(s) · {a.plan.packs} pacotes{a.customerName ? ` · ${a.customerName}` : ""}{a.orderNumber ? ` (pedido P${String(a.orderNumber).padStart(5, "0")})` : ""}
            {" · "}{a.plan.kinds.padrao} Padrão{a.plan.kinds.mitica ? ` · ${a.plan.kinds.mitica} Mítica(s)` : ""}{a.plan.kinds.reluzente ? ` · ${a.plan.kinds.reluzente} Reluzente(s)` : ""}
            {a.canceledAt ? " · DESFEITA" : ""}</p></div>
        <div className="row no-print" style={{ gap: 8 }}>
          <PrintButton />
          <Link className="btn btn-ghost" href="/app/producao#embalar">Voltar para a Produção</Link>
        </div>
      </div>

      <section className="card">
        <div className="card-head"><h2>Separe antes de montar</h2><span className="muted small">total por personagem</span></div>
        <div className="box-totals">
          {(Object.keys(RAR) as (keyof typeof RARITY)[]).map((r) => {
            const rows = a.plan.totals.filter((x) => x.rarity === r);
            if (!rows.length) return null;
            return <div key={r}><span className="label-like">{RAR[r]}</span><ul>{rows.map((x) => <li key={x.name}><span>{x.name}</span><b>{x.qty}</b></li>)}</ul></div>;
          })}
        </div>
      </section>

      <section className="card" style={{ marginTop: 16 }}>
        <div className="card-head"><h2>Caixa por caixa</h2><span className="muted small">tique cada pacote ao colocar; embaralhe dentro da caixa</span></div>
        {boxes.length === 0 && <p className="muted">Caixas montadas antes do ERP: só o total por personagem ficou registrado.{a.notes ? ` ${a.notes}` : ""}</p>}
        <div className="box-sheet">
          {boxes.map((b) => (
            <div key={b.no} className={`box-card ${b.kind !== "padrao" ? "kind-mitica" : ""}`}>
              <h3><span>Caixa nº {b.no}</span><span className="badge">{BOX_KIND_LABEL[b.kind]}</span></h3>
              <ul>{b.items.map((it) => <li key={`${it.name}${it.shiny ? "*" : ""}`}><span className="ck" aria-hidden />{it.name}{it.shiny ? " (Reluzente)" : ""}<b>{it.qty}</b></li>)}</ul>
              <p className="muted small" style={{ margin: "6px 0 0" }}>{b.total} pacotes</p>
            </div>
          ))}
        </div>
      </section>

      {a.isLast && boxes.length > 0 && can(t, "production.execute") && (
        <section className="card no-print" style={{ marginTop: 16 }}>
          <ActionForm action={undoBoxesAction}>
            <input type="hidden" name="id" value={a.id} />
            <p className="muted small" style={{ marginTop: 0 }}>Montou errado ou desistiu? Dá para desfazer esta montagem (só a última). A próxima volta a ser a caixa nº {a.firstNo}.</p>
            <Submit className="btn btn-ghost">Desfazer esta montagem</Submit>
          </ActionForm>
        </section>
      )}
    </>
  );
}
