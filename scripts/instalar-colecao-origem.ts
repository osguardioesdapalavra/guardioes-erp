/**
 * Instalação: cadastra a Coleção Origem na organização dos Guardiões.
 * Roda uma vez, por quem administra o sistema (não existe botão na tela).
 *
 * Pré-requisito: o Daniel já criou a conta e a organização pela tela "Criar conta".
 * Uso:
 *   DATABASE_URL=<papel erp_app de produção> npx tsx scripts/instalar-colecao-origem.ts \
 *     --email vandooo@gmail.com --org guardioes-da-palavra
 *
 * Segurança: usa o papel restrito da aplicação e o mesmo serviço da tela (permissão
 * catalog.manage, RLS, auditoria). Só cria o que falta; rodar de novo não duplica nada.
 */
import { config } from "dotenv";
import { and, eq } from "drizzle-orm";

config({ path: ".env.local", quiet: true });
config({ quiet: true });

function arg(name: string) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const email = arg("email")?.toLowerCase();
  const slug = arg("org") ?? "guardioes-da-palavra";
  if (!email) throw new Error("Informe --email do administrador da organização.");

  const { inScope, closeDb } = await import("../src/server/db/client");
  const { memberships, organizations, users } = await import("../src/server/db/schema");
  const { seedColecaoOrigem } = await import("../src/server/modules/catalog/seed-origem");
  try {
    const [user] = await inScope({}, (tx) => tx.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1));
    if (!user) throw new Error(`Nenhuma conta com o e-mail ${email}. Crie a conta pela tela primeiro.`);
    // a RLS só mostra as organizações em que esse usuário é membro ativo
    const [org] = await inScope({ userId: user.id }, (tx) => tx.select({ id: organizations.id, name: organizations.name })
      .from(organizations).innerJoin(memberships, eq(memberships.orgId, organizations.id))
      .where(and(eq(organizations.slug, slug), eq(memberships.userId, user.id), eq(memberships.status, "active"))).limit(1));
    if (!org) throw new Error(`O usuário não é membro ativo da organização "${slug}".`);
    const r = await seedColecaoOrigem({ userId: user.id, orgId: org.id });
    console.log(`✔ ${org.name}: ${r.created} itens criados, ${r.skipped} já existiam, ${r.composicoes} composições definidas.`);
  } finally {
    await closeDb();
  }
}

main().catch((e) => { console.error(`✖ ${e.message ?? e}`); process.exit(1); });

