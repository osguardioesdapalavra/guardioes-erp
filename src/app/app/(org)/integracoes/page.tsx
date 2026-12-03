import Link from "next/link";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { melhorEnvioStatus } from "@/server/modules/integrations/melhorenvio";
import { requireTenant } from "@/server/web/session";
import { DisconnectButton } from "./forms";

export const metadata = { title: "Integrações" };
const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

export default async function Page({ searchParams }: { searchParams: Promise<{ ok?: string; erro?: string }> }) {
  const t = await requireTenant();
  if (!can(t, "sales.read")) return <NoAccess />;
  const sp = await searchParams;
  const s = await melhorEnvioStatus(t);
  const manage = can(t, "integrations.manage");
  const c = s.connection;
  const fmt = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: t.timezone });
  return (
    <>
      <div className="crumbs"><Link href="/app/configuracoes">Configurações</Link> / Integrações</div>
      <div className="page-head"><div><h1>Integrações</h1><p>Contas de outros serviços que o ERP usa em seu nome.</p></div></div>
      {sp.ok === "melhorenvio" && <div className="alert ok" role="status">Melhor Envio conectado.</div>}
      {sp.erro && <div className="alert error" role="alert">{sp.erro.slice(0, 300)}</div>}

      <section className="card" aria-label="Melhor Envio">
        <div className="card-head">
          <h2>Melhor Envio</h2>
          {c ? <span className="badge ok">conectado{s.env === "sandbox" ? " · teste (sandbox)" : ""}</span> : <span className="badge">não conectado</span>}
        </div>
        <p className="muted small" style={{ marginTop: 0 }}>Cotação de frete, compra e impressão das etiquetas (Correios, Jadlog, Loggi…) e rastreio dos pedidos.</p>
        {!s.configured && <p className="warn-text small">Faltam MELHORENVIO_CLIENT_ID e MELHORENVIO_CLIENT_SECRET na Netlify do ERP.</p>}
        {c && (
          <dl className="kv">
            <dt>Conta</dt><dd>{c.account.name ?? "—"}{c.account.email ? ` · ${c.account.email}` : ""}</dd>
            <dt>Lojas (remetente)</dt><dd>{c.account.companies?.length ? c.account.companies.map((x) => x.name).join(", ") : "nenhuma loja cadastrada no Melhor Envio"}</dd>
            <dt>Saldo da carteira</dt><dd>{s.balance === null ? "—" : <b>{brl(s.balance)}</b>}</dd>
            <dt>Conectado em</dt><dd>{fmt.format(c.connectedAt)}</dd>
          </dl>
        )}
        {s.problem && <p className="warn-text small">{s.problem}</p>}
        {manage && s.configured && (
          <div className="row" style={{ gap: 8, marginTop: 12 }}>
            <a className="btn btn-primary" href="/api/integracoes/melhorenvio/conectar">{c ? "Reconectar" : "Conectar Melhor Envio"}</a>
            {c && <DisconnectButton />}
          </div>
        )}
        {manage && <p className="muted small" style={{ marginTop: 12 }}>Endereço de retorno cadastrado no aplicativo do Melhor Envio: <span className="mono">{s.redirectUri}</span></p>}
      </section>
    </>
  );
}
