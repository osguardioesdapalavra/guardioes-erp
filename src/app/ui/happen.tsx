"use client";

/** O quadro "Vai acontecer": o que muda no estoque e no custo, em português, antes de confirmar. */
export function Happen({ lines, warn }: { lines: React.ReactNode[]; warn?: React.ReactNode[] }) {
  const w = (warn ?? []).filter(Boolean);
  return (
    <div className="happen">
      <b className="happen-k">Vai acontecer</b>
      <ul>{lines.filter(Boolean).map((l, i) => <li key={i}>{l}</li>)}</ul>
      {w.length > 0 && <ul className="happen-warn">{w.map((l, i) => <li key={i}>{l}</li>)}</ul>}
    </div>
  );
}

