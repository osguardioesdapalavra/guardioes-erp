import { redirect } from "next/navigation";

/** Revendedores agora fica em Clientes (Lojistas e Cadastros do site): um lugar só. Link antigo continua funcionando. */
export default async function Page({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const sp = await searchParams;
  if (sp.status === "aprovado" || sp.status === "recusado") redirect(`/app/clientes?tipo=cadastros&situacao=${sp.status}`);
  redirect(sp.status ? "/app/clientes?tipo=cadastros" : "/app/clientes?tipo=lojistas");
}
