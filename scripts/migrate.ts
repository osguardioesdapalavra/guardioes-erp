/**
 * Aplica as migrações SQL de db/migrations em ordem, cada uma numa transação.
 * Usa DATABASE_OWNER_URL (papel dono das tabelas), nunca o papel da aplicação.
 * Guarda o checksum de cada arquivo: se uma migração já aplicada for editada,
 * o processo para em vez de deixar o banco divergir do código.
 *
 *   npm run db:migrate            → banco de desenvolvimento
 *   npm run db:migrate -- --test  → banco de testes
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import postgres from "postgres";
import { config } from "dotenv";

config({ path: ".env.local", quiet: true });
config({ quiet: true });

export async function migrate(url: string, log = console.log) {
  const sql = postgres(url, { max: 1, onnotice: () => {} });
  try {
    await sql`create schema if not exists erp_meta`;
    await sql`create table if not exists erp_meta.schema_migrations (
      name text primary key, checksum text not null, applied_at timestamptz not null default now())`;
    const dir = path.join(process.cwd(), "db", "migrations");
    const files = readdirSync(dir).filter((f) => /^\d{4}_.+\.sql$/.test(f)).sort();
    const applied = new Map(
      (await sql<{ name: string; checksum: string }[]>`select name, checksum from erp_meta.schema_migrations`)
        .map((r) => [r.name, r.checksum]),
    );
    let count = 0;
    for (const f of files) {
      const body = readFileSync(path.join(dir, f), "utf8");
      const sum = createHash("sha256").update(body).digest("hex");
      const prev = applied.get(f);
      if (prev) {
        if (prev !== sum) throw new Error(`Migração ${f} foi alterada depois de aplicada. Crie uma nova migração.`);
        continue;
      }
      await sql.begin(async (tx) => {
        await tx.unsafe(body);
        await tx`insert into erp_meta.schema_migrations (name, checksum) values (${f}, ${sum})`;
      });
      log(`✔ ${f}`);
      count++;
    }
    log(count ? `${count} migração(ões) aplicada(s).` : "Banco já está atualizado.");
  } finally {
    await sql.end();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const test = process.argv.includes("--test");
  const url = test ? process.env.TEST_DATABASE_OWNER_URL : process.env.DATABASE_OWNER_URL;
  if (!url) {
    console.error(`Defina ${test ? "TEST_DATABASE_OWNER_URL" : "DATABASE_OWNER_URL"} no .env.local`);
    process.exit(1);
  }
  migrate(url).catch((e) => { console.error(e.message ?? e); process.exit(1); });
}

