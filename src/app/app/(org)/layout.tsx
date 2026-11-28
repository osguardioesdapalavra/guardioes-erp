import Link from "next/link";
import { logoutAction, switchOrgAction } from "@/app/actions/auth";
import { BottomNav, NavLink } from "@/app/ui/nav";
import { can } from "@/server/modules/access/context";
import { requireTenant } from "@/server/web/session";

export default async function OrgLayout({ children }: { children: React.ReactNode }) {
  const t = await requireTenant();
  const orgs = t.orgs;
  const current = orgs.find((o) => o.id === t.orgId);
  return (
    <div className="shell">
      <aside className="side">
        <Link href="/app" className="brand">
          {/* eslint-disable-next-line @next/next/no-img-element -- ícone de 36 px, sem ganho em otimizar */}
          <img className="brand-mark" src="/icon-192.png" alt="" width={36} height={36} />
          <span><b>{process.env.APP_NAME ?? "ERP 3D"}</b><small>Gestão para fábricas 3D</small></span>
        </Link>
        <nav className="nav nav-group" aria-label="Principal">
          <NavLink href="/app" exact>Painel</NavLink>
          {can(t, "sales.read") && <NavLink href="/app/pedidos">Pedidos</NavLink>}
          {can(t, "sales.read") && <NavLink href="/app/envios">Envios</NavLink>}
          {can(t, "production.read") && <NavLink href="/app/producao">Produção</NavLink>}
          {can(t, "inventory.read") && <NavLink href="/app/estoque">Estoque</NavLink>}
          {can(t, "sales.read") && <NavLink href="/app/consignado">Consignado</NavLink>}
          {can(t, "sales.read") && <NavLink href="/app/influenciadores">Influenciadores</NavLink>}
          {can(t, "purchasing.read") && <NavLink href="/app/compras">Compras</NavLink>}
          {can(t, "finance.read") && <NavLink href="/app/financeiro/visao" match="/app/financeiro">Financeiro</NavLink>}
          {can(t, "catalog.read") && <NavLink href="/app/catalogo">Catálogo</NavLink>}
        </nav>
      </aside>
      <div className="main">
        <header className="topbar">
          <div className="org-pill">
            <b title={current?.name}>{current?.name ?? "Organização"}</b>
            <span className="role-chip">{t.roleName}</span>
            {orgs.length > 1 && (
              <form action={switchOrgAction} className="row hide-sm">
                <label className="sr-only" htmlFor="orgId">Trocar organização</label>
                <select id="orgId" name="orgId" defaultValue={t.orgId} style={{ minHeight: 34, padding: "4px 8px", width: "auto" }}>
                  {orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                </select>
                <button className="btn btn-ghost btn-sm">Trocar</button>
              </form>
            )}
          </div>
          <div className="top-actions">
            <Link href="/app/configuracoes" className="btn btn-ghost btn-sm gear" aria-label="Configurações" title="Configurações">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <circle cx="12" cy="12" r="3" />
                <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
              </svg>
              <span className="hide-sm">Configurações</span>
            </Link>
            <Link href="/app/conta" className="btn btn-ghost btn-sm">{t.session.user.name.split(" ")[0]}</Link>
            <form action={logoutAction}><button className="btn btn-ghost btn-sm">Sair</button></form>
          </div>
        </header>
        <main className="content">{children}</main>
        <BottomNav
          main={[
            { href: "/app", label: "Painel", exact: true, icon: "painel" },
            ...(can(t, "sales.read") ? [{ href: "/app/pedidos", label: "Pedidos", icon: "pedidos" }] : []),
            ...(can(t, "production.read") ? [{ href: "/app/producao", label: "Produção", icon: "producao" }] : []),
            ...(can(t, "finance.read") ? [{ href: "/app/financeiro/visao", match: "/app/financeiro", label: "Financeiro", icon: "financeiro" }] : []),
          ]}
          more={[
            ...(can(t, "sales.read") ? [{ href: "/app/envios", label: "Envios", icon: "" }] : []),
            ...(can(t, "inventory.read") ? [{ href: "/app/estoque", label: "Estoque", icon: "" }] : []),
            ...(can(t, "sales.read") ? [{ href: "/app/consignado", label: "Consignado", icon: "" }] : []),
            ...(can(t, "sales.read") ? [{ href: "/app/influenciadores", label: "Influenciadores", icon: "" }] : []),
            ...(can(t, "purchasing.read") ? [{ href: "/app/compras", label: "Compras", icon: "" }] : []),
            ...(can(t, "catalog.read") ? [{ href: "/app/catalogo", label: "Catálogo", icon: "" }] : []),
            { href: "/app/configuracoes", label: "Configurações", icon: "" },
          ]}
        />
      </div>
    </div>
  );
}
