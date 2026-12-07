import Link from "next/link";
import { can } from "@/server/modules/access/context";
import { allowed, CADASTROS } from "@/server/modules/access/menu";
import { requireTenant } from "@/server/web/session";

export const metadata = { title: "Cadastros" };

/** Central de cadastros: tudo o que é "ficha" mora aqui (como no Bling e no TOTVS); os módulos só usam. */
export default async function Page() {
  const t = await requireTenant();
  const list = CADASTROS.filter((c) => allowed(c.anyOf, (p) => can(t, p)));
  return (
    <>
      <div className="page-head">
        <div><h1>Cadastros</h1><p>Produtos, clientes, fornecedores, funcionários, vendedores e tabelas num lugar só. Os outros módulos usam o que estiver aqui.</p></div>
      </div>
      <div className="cad-grid">
        {list.map((c) => (
          <section key={c.key} className="cad-card">
            <h2><Link href={c.href}>{c.title}</Link></h2>
            <p>{c.text}</p>
            <div className="row" style={{ gap: 8 }}>
              <Link className="btn btn-primary btn-sm" href={c.href}>Abrir</Link>
              {c.newHref && c.newPerm && can(t, c.newPerm) && <Link className="btn btn-ghost btn-sm" href={c.newHref}>Novo</Link>}
            </div>
          </section>
        ))}
      </div>
      <p className="muted small" style={{ marginTop: 16 }}>Empresa, equipe e papéis, integrações, expedição e auditoria ficam em <Link href="/app/configuracoes">Configurações</Link>.</p>
    </>
  );
}
