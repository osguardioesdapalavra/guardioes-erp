import { autoImportAction, syncSiteAction } from "@/app/actions/site";
import { ActionForm, Submit } from "@/app/ui/forms";
import type { getSiteSync } from "@/server/modules/sales/site-import";

/** Quadro "Pedidos do site": última importação, botão e liga/desliga da automática. */
export function SiteSync({ s, manage, tz }: { s: Awaited<ReturnType<typeof getSiteSync>>; manage: boolean; tz: string }) {
  const fmt = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: tz });
  const r = s.lastResult;
  return (
    <section className="card" style={{ marginBottom: 16 }}>
      <div className="card-head"><h2>Pedidos do site</h2>
        <span className="muted small">{s.lastRunAt ? `Última importação ${fmt.format(new Date(s.lastRunAt))}` : "Ainda não importado"}</span></div>
      {!s.configured ? (
        <p className="muted">Para importar, crie a variável secreta <code>SITE_PEDIDOS_SENHA</code> na Netlify do ERP (a mesma senha do /pedidos) e publique.</p>
      ) : (
        <>
          <p className="muted small">Lê os pedidos pagos de osguardioesdapalavra.com.br (somente leitura: o site não muda). Não duplica: cada GP-XXXXX entra uma vez.
            Estorno no Mercado Pago cancela o pedido aqui se ainda não foi separado.</p>
          {r && r.problems.length > 0 && <ul className="plain small" style={{ marginTop: 8 }}>{r.problems.slice(0, 5).map((p, i) => <li key={i} className="warn-text">• {p}</li>)}</ul>}
          {manage && (
            <div className="row" style={{ flexWrap: "wrap", gap: 10, marginTop: 10 }}>
              <ActionForm action={syncSiteAction}><Submit pendingText="Importando…">Importar agora</Submit></ActionForm>
              <ActionForm action={autoImportAction}>
                <input type="hidden" name="on" value={s.autoImport ? "0" : "1"} />
                <Submit className="btn btn-ghost" pendingText="Salvando…">{s.autoImport ? "Desligar importação automática" : "Ligar importação automática"}</Submit>
              </ActionForm>
            </div>
          )}
        </>
      )}
    </section>
  );
}

