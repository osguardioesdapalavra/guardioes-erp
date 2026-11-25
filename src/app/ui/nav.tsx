"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export function NavLink({ href, children, exact = false, match }: { href: string; children: React.ReactNode; exact?: boolean; match?: string }) {
  const path = usePathname();
  const base = match ?? href;   // ex.: o link abre a visão geral, mas fica aceso em todo o financeiro
  const active = exact ? path === href : path === base || path.startsWith(`${base}/`);
  return <Link href={href} aria-current={active ? "page" : undefined}>{children}</Link>;
}
