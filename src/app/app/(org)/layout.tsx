import Link from "next/link";
import { logoutAction, switchOrgAction } from "@/app/actions/auth";
import { BottomNav, NavLink } from "@/app/ui/nav";
import { can } from "@/server/modules/access/context";
import { actionsFor, menuFor } from "@/server/modules/access/menu";
import { CommandBar } from "@/app/ui/command-bar";
import { NoticeBell } from "@/app/ui/notice-bell";
import { MenuCloser } from "@/app/ui/menu-closer";
import { NewMenu } from "@/app/ui/new-menu";
import { requireTenant } from "@/server/web/session";
import { recoveryBadge } from "@/server/modules/sales/recovery";
import { ordersBadge } from "@/server/modules/sales/seen";

export default async function OrgLayout({ children }: { children: React.ReactNode }) {
  const t = await requireTenant();
  const orgs = t.orgs;
  const menu = menuFor((p) => can(t, p));
  const flat = menu.flatMap((g) => g.items);
  const actions = actionsFor((p) => can(t, p)).map((a) => ({ key: a.key, label: a.label, href: a.href, words: a.words }));
  const current = orgs.find((o) => o.id === t.orgId);
  // bolinha em "Recuperar vendas": novos "Para contatar" desde a última visita (se falhar, só não mostra)
  const badges: Record<string, number> = {};
  if (flat.some((i) => i.key === "recuperar")) {
    [badges.recuperar, badges.pedidos] = await Promise.all([recoveryBadge(t).catch(() => 0), ordersBadge(t).catch(() => 0)]);
  }
  return (
    <div className="shell">
      <aside className="side">
        <Link href="/app" className="brand">
          {/* eslint-disable-next-line @next/next/no-img-element -- ícone de 36 px, sem ganho em otimizar */}
          <img className="brand-mark" src="/icon-192.png" alt="" width={36} height={36} />
          <span><b>{process.env.APP_NAME ?? "ERP 3D"}</b><small>Gestão para fábricas 3D</small></span>
        </Link>
        {can(t, "finance.manage") && <NewMenu purchases={can(t, "purchasing.manage")} />}
        <nav className="nav nav-group" aria-label="Principal">
          {menu.map((g, gi) => (
            <div key={gi} className="nav-sec">
              {g.label && <div className="nav-label">{g.label}</div>}
              {g.items.map((i) => <NavLink key={i.key} href={i.href} exact={i.exact} match={i.match}>{i.label}{badges[i.key] ? <span className="nav-dot" aria-label={`${badges[i.key]} novos`}>{badges[i.key]}</span> : null}</NavLink>)}
            </div>
          ))}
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
          <CommandBar actions={actions} />
          <div className="top-actions">
            <NoticeBell />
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
        <MenuCloser />
        {!can(t, "sales.read") && can(t, "crm.read") ? (
          // vendedor (só CRM): a barra de baixo é o dia dele na rua
          <BottomNav
            main={[{ href: "/app/crm", label: "Hoje", exact: true, icon: "crm" }, { href: "/app/crm/prospeccao", label: "Prospecção", icon: "prospect" },
              { href: "/app/crm/pedidos", label: "Pedidos", icon: "pedidos" }, { href: "/app/crm/vendas", label: "Vendas", icon: "financeiro" }]}
            more={[{ href: "/app/avisos", label: "Avisos", icon: "" }, { href: "/app/conta", label: "Minha conta", icon: "" }]}
          />
        ) : <BottomNav
          main={flat.filter((i) => ["painel", "pedidos", "producao", "financeiro"].includes(i.key)).map((i) => ({ href: i.href, label: i.label, exact: i.exact, match: i.match, icon: i.icon ?? "" }))}
          more={[...flat.filter((i) => !["painel", "pedidos", "producao", "financeiro"].includes(i.key)).map((i) => ({ href: i.href, label: i.label, match: i.match, icon: "" })),
            { href: "/app/avisos", label: "Avisos", icon: "" }, { href: "/app/configuracoes", label: "Configurações", icon: "" }]}
        />}
      </div>
    </div>
  );
}
