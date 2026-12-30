"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";

/**
 * Lista longa com busca: digite e a lista vai filtrando (sem acento, maiúscula ou ordem das palavras importar).
 * ↑ ↓ escolhem, Enter confirma, Esc volta ao que estava. Envia o valor num campo escondido com `name`,
 * então serve no lugar de um <select> dentro de qualquer formulário.
 */
export type SearchOption = { value: string; label: string; hint?: string };

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export function SearchSelect({ name, options, value, defaultValue = "", onChange, placeholder = "Digite para buscar…", required, id, ariaLabel, style, create }: {
  name: string; options: SearchOption[]; value?: string; defaultValue?: string; onChange?: (v: string) => void;
  placeholder?: string; required?: boolean; id?: string; ariaLabel?: string; style?: React.CSSProperties;
  /** opção fixa no fim da lista (ex.: "+ Novo cliente"): recebe o que foi digitado */
  create?: { label: string; onCreate: (typed: string) => void };
}) {
  const auto = useId();
  const inputId = id ?? `ss-${auto}`;
  const listId = `${inputId}-lista`;
  const [inner, setInner] = useState(defaultValue);
  const cur = value ?? inner;
  const selected = options.find((o) => o.value === cur) ?? null;
  const [q, setQ] = useState<string | null>(null);   // null = mostrando o escolhido
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);

  const shown = useMemo(() => {
    const words = norm(q ?? "").split(/\s+/).filter(Boolean);
    const hit = words.length ? options.filter((o) => { const t = norm(`${o.label} ${o.hint ?? ""}`); return words.every((w) => t.includes(w)); }) : options;
    return hit.slice(0, 80);
  }, [q, options]);

  useEffect(() => {   // obrigatório: avisa no próprio campo de busca
    input.current?.setCustomValidity(required && !cur ? "Escolha uma opção da lista." : "");
  }, [required, cur]);
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  const pick = (o: SearchOption) => {
    if (value === undefined) setInner(o.value);
    onChange?.(o.value);
    setQ(null); setOpen(false);
  };
  const close = () => { setQ(null); setOpen(false); };
  const createIdx = create ? shown.length : -1;
  const doCreate = () => { const typed = (q ?? "").trim(); setQ(null); setOpen(false); create?.onCreate(typed); };

  return (
    <div className="ss" style={style}>
      <input type="hidden" name={name} value={cur} />
      <input ref={input} id={inputId} type="text" role="combobox" aria-expanded={open} aria-controls={listId} aria-autocomplete="list"
        aria-label={ariaLabel} autoComplete="off" spellCheck={false}
        aria-activedescendant={open && shown[active] ? `${listId}-${active}` : undefined}
        value={q ?? (selected ? selected.label : "")} placeholder={selected ? selected.label : placeholder}
        onFocus={(e) => { e.currentTarget.select(); setOpen(true); setActive(Math.max(0, shown.findIndex((o) => o.value === cur))); }}
        onChange={(e) => { setQ(e.target.value); setOpen(true); setActive(0); }}
        onBlur={() => setTimeout(close, 120)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setOpen(true); setActive((a) => Math.min(shown.length - (create ? 0 : 1), a + 1)); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
          else if (e.key === "Enter" && open) { e.preventDefault(); if (active === createIdx) doCreate(); else if (shown[active]) pick(shown[active]); }
          else if (e.key === "Escape" && open) { e.preventDefault(); e.stopPropagation(); close(); }
        }} />
      {open && (
        <ul ref={list} id={listId} role="listbox" className="ss-list">
          {shown.length === 0 && !create ? <li className="ss-none">Nada encontrado para “{q}”.</li> : shown.map((o, i) => (
            <li key={o.value} id={`${listId}-${i}`} data-i={i} role="option" aria-selected={o.value === cur}
              className={`${i === active ? "on" : ""} ${o.value === cur ? "sel" : ""}`}
              onMouseDown={(e) => { e.preventDefault(); pick(o); }} onMouseEnter={() => setActive(i)}>
              <span className="ss-label">{o.label}</span>{o.hint && <span className="ss-hint">{o.hint}</span>}
            </li>))}
          {create && (
            <li id={`${listId}-${createIdx}`} data-i={createIdx} role="option" aria-selected={false} className={`ss-create ${active === createIdx ? "on" : ""}`}
              onMouseDown={(e) => { e.preventDefault(); doCreate(); }} onMouseEnter={() => setActive(createIdx)}>
              <span>+ {create.label}{q?.trim() ? `: “${q.trim()}”` : ""}</span>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
