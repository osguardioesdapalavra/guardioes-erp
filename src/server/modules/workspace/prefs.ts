/** Atalhos favoritos de cada pessoa (Painel). Sem escolha, vale um conjunto padrão filtrado pelo papel. */
import { and, eq } from "drizzle-orm";
import { userPrefs } from "@/server/db/schema";
import { runAs, can, type Actor } from "@/server/modules/access/context";
import { ACTIONS, DEFAULT_SHORTCUTS, allowed } from "@/server/modules/access/menu";

export async function myShortcuts(actor: Actor) {
  return runAs(actor, null, async (tx, ctx) => {
    const [p] = await tx.select().from(userPrefs).where(and(eq(userPrefs.userId, ctx.userId), eq(userPrefs.orgId, ctx.orgId)));
    const mine = p?.shortcuts?.length ? p.shortcuts : DEFAULT_SHORTCUTS;
    const ok = ACTIONS.filter((a) => allowed(a.anyOf, (x) => can(ctx, x)));
    return { chosen: mine.map((k) => ok.find((a) => a.key === k)).filter((a): a is (typeof ACTIONS)[number] => !!a), options: ok, custom: !!p?.shortcuts?.length };
  });
}

export async function saveShortcuts(actor: Actor, keys: string[]) {
  return runAs(actor, null, async (tx, ctx) => {
    const valid = keys.filter((k) => ACTIONS.some((a) => a.key === k)).slice(0, 12);
    await tx.insert(userPrefs).values({ orgId: ctx.orgId, userId: ctx.userId, shortcuts: valid })
      .onConflictDoUpdate({ target: [userPrefs.orgId, userPrefs.userId], set: { shortcuts: valid, updatedAt: new Date() } });
    return valid;
  });
}
