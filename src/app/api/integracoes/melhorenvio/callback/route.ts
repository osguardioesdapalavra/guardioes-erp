import { timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { connectMelhorEnvio, ME_STATE_COOKIE as STATE_COOKIE } from "@/server/modules/integrations/melhorenvio";
import { requireTenant } from "@/server/web/session";

export const dynamic = "force-dynamic";

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** Volta da autorização no Melhor Envio: confere o state, troca o código pelos tokens e volta para a tela. */
export async function GET(req: Request) {
  const t = await requireTenant();
  const url = new URL(req.url);
  const back = new URL("/app/integracoes", process.env.APP_URL ?? req.url);
  const jar = await cookies();
  const saved = jar.get(STATE_COOKIE)?.value ?? "";
  jar.delete({ name: STATE_COOKIE, path: "/api/integracoes/melhorenvio" });
  const [state, orgId] = saved.split(".");
  try {
    if (url.searchParams.get("error")) throw new Error(url.searchParams.get("error_description") ?? "A autorização foi negada no Melhor Envio.");
    const got = url.searchParams.get("state") ?? "";
    if (!state || !same(state, got) || orgId !== t.orgId) throw new Error("A autorização expirou ou veio de outra janela. Clique em Conectar de novo.");
    await connectMelhorEnvio(t, url.searchParams.get("code") ?? "");
    back.searchParams.set("ok", "melhorenvio");
  } catch (e) {
    back.searchParams.set("erro", (e instanceof Error ? e.message : "Falha ao conectar.").slice(0, 300));
  }
  return NextResponse.redirect(back, 303);
}
