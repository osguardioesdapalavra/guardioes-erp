/** Garante que o espelho tipado (schema.ts) bate com o banco gerado pelas migrações. */
import { describe, expect, it } from "vitest";
import { getTableConfig } from "drizzle-orm/pg-core";
import { tables } from "@/server/db/schema";
import { ownerSql } from "../helpers";

describe("schema.ts × migrações", () => {
  it("todas as colunas e tabelas coincidem", async () => {
    const sql = ownerSql();
    const rows = await sql<{ table_name: string; column_name: string }[]>`
      select table_name, column_name from information_schema.columns
       where table_schema = 'erp' and table_name in (select tablename from pg_tables where schemaname = 'erp')`;
    await sql.end();
    const db = new Map<string, Set<string>>();
    for (const r of rows) (db.get(r.table_name) ?? db.set(r.table_name, new Set()).get(r.table_name)!).add(r.column_name);
    for (const [name, table] of Object.entries(tables)) {
      const cols = new Set(getTableConfig(table).columns.map((c) => c.name));
      expect([...cols].sort(), `tabela ${name}`).toEqual([...(db.get(name) ?? [])].sort());
    }
    expect([...db.keys()].sort()).toEqual(Object.keys(tables).sort());
  });
});

