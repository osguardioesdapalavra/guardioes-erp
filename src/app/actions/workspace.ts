"use server";

import { revalidatePath } from "next/cache";
import { searchAll } from "@/server/modules/workspace/search";
import { markNotices, unreadCount } from "@/server/modules/workspace/notices";
import { saveShortcuts } from "@/server/modules/workspace/prefs";
import { requireTenant } from "@/server/web/session";
import { toFormState, type FormState } from "@/server/web/form";

const actorOf = async () => { const t = await requireTenant(); return { userId: t.userId, orgId: t.orgId, ip: t.ip }; };

export async function searchAction(q: string) {
  try { return await searchAll(await actorOf(), q); } catch { return []; }
}

export async function noticeCountAction() {
  try { return await unreadCount(await actorOf()); } catch { return { unread: 0, urgent: 0 }; }
}

export async function markNoticesAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    await markNotices(await actorOf(), f.getAll("key").map(String), f.get("read") !== "0");
    revalidatePath("/app/avisos"); revalidatePath("/app");
    return { ok: true, message: f.get("read") === "0" ? "Voltou para não lidos." : "Marcado como lido.", at: Date.now() };
  } catch (e) { return toFormState(e); }
}

export async function saveShortcutsAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    await saveShortcuts(await actorOf(), f.getAll("shortcut").map(String));
    revalidatePath("/app");
    return { ok: true, message: "Atalhos salvos.", at: Date.now() };
  } catch (e) { return toFormState(e); }
}
