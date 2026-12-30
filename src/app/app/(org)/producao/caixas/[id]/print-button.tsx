"use client";

export function PrintButton() {
  return <button type="button" className="btn btn-accent" onClick={() => window.print()}>Imprimir</button>;
}
