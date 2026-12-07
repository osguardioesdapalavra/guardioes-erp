"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { searchAction } from "@/app/actions/workspace";

type Action = { key: string; label: string; href: string; words: string };
type Hit = { group: string; label: string; sub: string; href: string };
const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/**
 * "Buscar ou fazer…" no topo: acha pedido (P00011, nome, CPF), cliente, produto e fornecedor, e também faz ações
 * ("novo pedido", "lançar conta"). Atalho: Ctrl+K (ou ⌘K) de qualquer tela. Setas + Enter para escolher.
 */
export function CommandBar({ actions }: { actions: Action[] }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [hits, setHits] = useState<Hit[]>([]);
  const [sel, setSel] = useState(0);
  const [pending, start] = useTransition();
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); input.current?.focus(); setOpen(true); }
    };
    const out = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    window.addEventListener("keydown", k); document.addEventListener("mousedown", out);
    return () => { window.removeEventListener("keydown", k); document.removeEventListener("mousedown", out); };
  }, []);

  useEffect(() => {
    if (q.trim().length < 2) return;
    const id = setTimeout(() => start(async () => setHits(await searchAction(q))), 180);
    return () => clearTimeout(id);
  }, [q]);

  const acts = useMemo(() => {
    const n = norm(q.trim());
    const list = n ? actions.filter((a) => norm(`${a.label} ${a.words}`).includes(n) || n.split(" ").every((w) => norm(`${a.label} ${a.words}`).includes(w))) : actions;
    return list.slice(0, n ? 5 : 6).map((a) => ({ group: "Fazer", label: a.label, sub: "", href: a.href }));
  }, [q, actions]);
  const items = [...acts, ...(q.trim().length >= 2 ? hits : [])];
  const go = (h: Hit) => { setOpen(false); setQ(""); input.current?.blur(); router.push(h.href); };

  return (
    <div className="cmd" ref={box}>
      <svg className="cmd-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
      <input ref={input} value={q} placeholder="Buscar ou fazer…" aria-label="Buscar pedido, cliente, produto ou ação" role="combobox"
        aria-expanded={open && items.length > 0} aria-controls="cmd-list" aria-autocomplete="list"
        onFocus={() => setOpen(true)} onChange={(e) => { setQ(e.target.value); setSel(0); setOpen(true); }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setSel((s) => Math.min(s + 1, items.length - 1)); }
          if (e.key === "ArrowUp") { e.preventDefault(); setSel((s) => Math.max(s - 1, 0)); }
          if (e.key === "Enter" && items[sel]) { e.preventDefault(); go(items[sel]); }
          if (e.key === "Escape") { setOpen(false); input.current?.blur(); }
        }} />
      <kbd className="cmd-kbd">Ctrl K</kbd>
      {open && (items.length > 0 || (q.trim().length >= 2 && !pending)) && (
        <div className="cmd-pop" id="cmd-list" role="listbox">
          {items.length === 0 && <div className="cmd-empty">Nada encontrado para “{q}”.</div>}
          {items.map((h, i) => (
            <div key={`${h.group}-${h.href}-${i}`}>
              {(i === 0 || items[i - 1].group !== h.group) && <div className="cmd-group">{h.group}</div>}
              <button type="button" role="option" aria-selected={i === sel} className={i === sel ? "on" : ""}
                onMouseEnter={() => setSel(i)} onClick={() => go(h)}>
                <span>{h.label}</span>{h.sub && <small>{h.sub}</small>}
              </button>
            </div>
          ))}
          {pending && <div className="cmd-empty">Buscando…</div>}
        </div>
      )}
    </div>
  );
}
