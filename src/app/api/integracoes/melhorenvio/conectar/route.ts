import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { newToken } from "@/server/lib/crypto";
import { can } from "@/server/modules/access/context";
import { authorizeUrl, ME_STATE_COOKIE } from "@/server/modules/integrations/melhorenvio";
import { requireTenant } from "@/server/web/session";

export const dynamic = "force-dynamic";
const STATE_COOKIE = ME_STATE_COOKIE;

/** Leva para a tela de autorização do Melhor Envio (o "state" volta no callback e é conferido). */
export async function GET(req: Request) {
  const t = await requireTenant();
  const back = new URL("/app/integracoes", process.env.APP_URL ?? req.url);
  if (!can(t, "integrations.manage")) { back.searchParams.set("erro", "Seu papel não pode configurar integrações."); return NextResponse.redirect(back, 303); }
  try {
    const state = newToken();
    (await cookies()).set(STATE_COOKIE, `${state}.${t.orgId}`, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax",
      path: "/api/integracoes/melhorenvio", maxAge: 600 });
    return NextResponse.redirect(authorizeUrl(state), 303);
  } catch (e) {
    back.searchParams.set("erro", e instanceof Error ? e.message : "Falha ao iniciar a conexão.");
    return NextResponse.redirect(back, 303);
  }
}
