import { NextResponse, type NextRequest } from "next/server";

/**
 * Checagem otimista: sem cookie de sessão, /app manda para /entrar.
 * A verificação de verdade (sessão válida, vínculo, permissão) acontece no servidor
 * em cada página, Server Action e rota da API.
 */
export function proxy(req: NextRequest) {
  if (!req.cookies.has("erp_sessao")) {
    const url = new URL("/entrar", req.url);
    if (req.nextUrl.pathname !== "/app") url.searchParams.set("next", req.nextUrl.pathname);
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = { matcher: ["/app/:path*"] };

