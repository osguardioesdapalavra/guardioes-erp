"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";

const under = (path: string, base: string) => path === base || path.startsWith(`${base}/`);
/** Ex.: o link abre a visão geral, mas fica aceso em todo o financeiro; Cadastros fica aceso em produtos, clientes… */
const isOn = (path: string, href: string, exact?: boolean, match?: string | string[]) =>
  exact ? path === href : (Array.isArray(match) ? match : [match ?? href]).some((b) => under(path, b));

export function NavLink({ href, children, exact = false, match }: { href: string; children: React.ReactNode; exact?: boolean; match?: string | string[] }) {
  const path = usePathname();
  const active = isOn(path, href, exact, match);
  return <Link href={href} aria-current={active ? "page" : undefined}>{children}</Link>;
}

type NavItem = { href: string; label: string; exact?: boolean; match?: string | string[]; icon: string };

const ICONS: Record<string, React.ReactNode> = {
  painel: <path d="M3 13h8V3H3zm10 8h8V11h-8zM3 21h8v-6H3zm10-18v6h8V3z" />,
  pedidos: <path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4zM3 6h18M16 10a4 4 0 0 1-8 0" />,
  producao: <path d="M6 9V2h12v7M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2M6 14h12v8H6z" />,
  financeiro: <path d="M12 1v22M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />,
  mais: <path d="M3 12h18M3 6h18M3 18h18" />,
  crm: <path d="M12 22s-7-6.2-7-12a7 7 0 0 1 14 0c0 5.8-7 12-7 12zM12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z" />,
  prospect: <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM19 8v6M22 11h-6" />,
};
const Icon = ({ name }: { name: string }) => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{ICONS[name]}</svg>
);

/** Celular: barra fixa embaixo com as 4 telas do dia a dia; o resto fica em "Mais". */
export function BottomNav({ main, more }: { main: NavItem[]; more: NavItem[] }) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const on = (i: NavItem) => isOn(path, i.href, i.exact, i.match);
  const moreOn = more.some(on);
  return (
    <>
      {open && <div className="sheet-backdrop" onClick={() => setOpen(false)} aria-hidden />}
      {open && (
        <nav className="sheet" aria-label="Mais telas">
          {more.map((i) => <Link key={i.href} href={i.href} aria-current={on(i) ? "page" : undefined} onClick={() => setOpen(false)}>{i.label}</Link>)}
        </nav>
      )}
      <nav className="bottom-nav" aria-label="Navegação rápida">
        {main.map((i) => (
          <Link key={i.href} href={i.href} aria-current={on(i) ? "page" : undefined} onClick={() => setOpen(false)}><Icon name={i.icon} /><span>{i.label}</span></Link>
        ))}
        {more.length > 0 && <button type="button" className={moreOn || open ? "on" : ""} aria-expanded={open} onClick={() => setOpen(!open)}><Icon name="mais" /><span>Mais</span></button>}
      </nav>
    </>
  );
}
