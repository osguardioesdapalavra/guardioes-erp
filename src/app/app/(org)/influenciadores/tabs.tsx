import Link from "next/link";

export function PartnerTabs({ on }: { on: "lista" | "repasses" }) {
  const tab = (key: typeof on, href: string, label: string) => (
    <Link href={href} className={on === key ? "on" : ""} aria-current={on === key ? "page" : undefined}>{label}</Link>
  );
  return (
    <nav className="tabs" aria-label="Influenciadores">
      {tab("lista", "/app/influenciadores", "Influenciadores")}
      {tab("repasses", "/app/influenciadores/repasses", "Repasses (dia 10)")}
    </nav>
  );
}
