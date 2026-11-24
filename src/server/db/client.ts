/**
 * Conexão com o banco e contexto de execução.
 *
 * Toda operação de dados roda dentro de uma transação que define:
 *   app.user_id → quem está agindo
 *   app.org_id  → a organização (tenant) da operação
 * As políticas de RLS do banco usam esses valores, então uma consulta
 * esquecida sem filtro de organização continua isolada.
 */
import postgres from "postgres";
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { sql } from "drizzle-orm";
import * as schema from "./schema";

export type Db = PostgresJsDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

type Holder = { client: postgres.Sql; db: Db; url: string };
const g = globalThis as unknown as { __erpDb?: Holder };

function databaseUrl() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL não configurada");
  return url;
}

export function getDb(): Db {
  const url = databaseUrl();
  if (!g.__erpDb || g.__erpDb.url !== url) {
    const client = postgres(url, {
      max: Number(process.env.DATABASE_POOL_MAX ?? 10),
      idle_timeout: 20,
      onnotice: () => {},
      // Supabase/PgBouncer em modo transação não aceita prepared statements
      prepare: process.env.DATABASE_PREPARE !== "false",
    });
    g.__erpDb = { client, db: drizzle(client, { schema }), url };
  }
  return g.__erpDb.db;
}

export async function closeDb() {
  if (g.__erpDb) { await g.__erpDb.client.end(); g.__erpDb = undefined; }
}

export type ScopeContext = { userId?: string | null; orgId?: string | null };

/** Executa fn numa transação com o contexto de usuário/organização aplicado. */
export async function inScope<T>(ctx: ScopeContext, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return getDb().transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.user_id', ${ctx.userId ?? ""}, true),
                                set_config('app.org_id',  ${ctx.orgId ?? ""}, true)`);
    return fn(tx);
  });
}

