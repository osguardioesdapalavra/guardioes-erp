"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { noticeCountAction } from "@/app/actions/workspace";

/** Sininho: conta os avisos não lidos depois que a tela abre (não atrasa o carregamento da página). */
export function NoticeBell() {
  const path = usePathname();
  const [n, setN] = useState<{ unread: number; urgent: number } | null>(null);
  useEffect(() => { let live = true; noticeCountAction().then((r) => { if (live) setN(r); }); return () => { live = false; }; }, [path]);
  const label = n?.unread ? `${n.unread} aviso(s) não lido(s)${n.urgent ? `, ${n.urgent} urgente(s)` : ""}` : "Avisos";
  return (
    <Link href="/app/avisos" className="btn btn-ghost btn-sm bell" aria-label={label} title={label}>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0" />
      </svg>
      {n && n.unread > 0 && <span className={`bell-n ${n.urgent ? "urgent" : ""}`}>{n.unread > 99 ? "99+" : n.unread}</span>}
    </Link>
  );
}
