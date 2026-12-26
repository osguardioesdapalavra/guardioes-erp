"use client";

import { useEffect } from "react";

const MENUS = "details.row-menu, details.period-pick, details.new-menu";

/**
 * Menus de "⋯" (details nativo) se comportam como menu: fecham ao clicar fora, ao apertar Esc,
 * ao abrir outro menu e ao escolher uma opção que abre janela (botão comum). Formulários de
 * dentro do menu seguem fechando quando a página recarrega.
 */
export function MenuCloser() {
  useEffect(() => {
    const closeAll = (except?: Element | null) => {
      document.querySelectorAll<HTMLDetailsElement>(`${MENUS}[open]`).forEach((d) => { if (d !== except) d.open = false; });
    };
    const onClick = (e: MouseEvent) => {
      const t = e.target as Element | null;
      const menu = t?.closest?.(MENUS) ?? null;
      closeAll(menu);                                   // fora (ou em outro menu): fecha os demais
      if (menu && t?.closest("button[type=button], a") && !t.closest("summary")) (menu as HTMLDetailsElement).open = false;
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") closeAll(); };
    document.addEventListener("click", onClick);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("click", onClick); document.removeEventListener("keydown", onKey); };
  }, []);
  return null;
}
