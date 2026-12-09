import Link from "next/link";
import { askCpfsAction } from "@/app/actions/site";
import { ActionForm, Submit } from "@/app/ui/forms";
import type { SiteCheck } from "@/server/modules/sales/site-check";

const SITE_PEDIDOS = "https://osguardioesdapalavra.com.br/pedidos";

/** Faixa do site no topo de Pedidos: números do site, conferência, buscar CPFs e o atalho dos cupons (que ficam no site). */
export function SiteStrip({ check, checkedAt, lastRunAt, manage, tz }: {
  check: SiteCheck | null; checkedAt: Date | null; lastRunAt: Date | string | null; manage: boolean; tz: string }) {
  const fmt = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: tz });
  return (
    <section className="card" style={{ marginBottom: 12, padding: "12px 16px" }} aria-label="Pedidos do site">
      <div className="row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
        <div>
          <b>Site</b>{" "}
          {check ? (
            <span>· {check.site.paid} pedidos pagos · {check.site.packs} pacotes vendidos · <b>{check.erp.toShip} a enviar</b> ({check.erp.packsToShip} pacotes)
              {" · "}{check.ok
                ? <span className="badge ok">site e ERP batendo</span>
                : <Link href="/app/pedidos/conferencia" className="badge danger">diferença na conferência</Link>}</span>
          ) : <span className="muted">· conferência ainda não rodou</span>}
          <div className="muted small">Atualiza sozinho a cada 5 minutos{lastRunAt ? ` · última leitura ${fmt.format(new Date(lastRunAt))}` : ""}
            {checkedAt ? ` · conferido ${fmt.format(checkedAt)}` : ""}</div>
        </div>
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          <Link className="btn btn-ghost btn-sm" href="/app/pedidos/conferencia">Conferência</Link>
          <Link className="btn btn-ghost btn-sm" href="/app/recuperar">Não pagos</Link>
          {manage && <ActionForm action={askCpfsAction} className="row"><Submit className="btn btn-ghost btn-sm" pendingText="Buscando…">Buscar CPFs</Submit></ActionForm>}
          <a className="btn btn-ghost btn-sm" href={SITE_PEDIDOS} target="_blank" rel="noopener noreferrer">Cupons (no site) ↗</a>
        </div>
      </div>
    </section>
  );
}
