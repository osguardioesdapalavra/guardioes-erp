/** Bolinha de novidades por lista, por pessoa (gravada no banco: igual no celular e no computador). */
import { and, eq, gt, inArray, sql } from "drizzle-orm";
import { listSeen, orders } from "@/server/db/schema";
import { runAs, type Actor } from "@/server/modules/access/context";

/** Pedidos: quantos pagos (a enviar) chegaram desde a última vez que a pessoa abriu Pedidos. */
export async function ordersBadge(actor: Actor) {
  return runAs(actor, "sales.read", async (tx, ctx) => {
    const [seen] = await tx.select().from(listSeen).where(and(eq(listSeen.userId, ctx.userId), eq(listSeen.list, "pedidos")));
    const since = seen?.seenAt ?? new Date(Date.now() - 2 * 86400_000);   // primeira vez: só os dos últimos 2 dias
    const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(orders)
      .where(and(inArray(orders.status, ["pago", "em_producao", "pronto"]), gt(orders.paidAt, since)));
    return n;
  });
}

export async function markListSeen(actor: Actor, list: "pedidos") {
  return runAs(actor, "sales.read", async (tx, ctx) => {
    await tx.insert(listSeen).values({ orgId: ctx.orgId, userId: ctx.userId, list, seenAt: new Date() })
      .onConflictDoUpdate({ target: [listSeen.orgId, listSeen.userId, listSeen.list], set: { seenAt: new Date() } });
  });
}
