import { adminSql } from "../helpers";

/** Contas a pagar (sem a de retenções) de um repasse, para testar a baixa pelo Financeiro. */
export async function listEntriesForPayout(payoutId: string) {
  const sql = adminSql();
  const rows = await sql<{ id: string }[]>`select id from erp.fin_entries where partner_payout_id = ${payoutId} and description not like 'Retenções do RPA%' order by created_at`;
  await sql.end();
  return rows;
}
