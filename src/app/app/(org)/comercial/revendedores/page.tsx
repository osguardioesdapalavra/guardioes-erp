import { redirect } from "next/navigation";

/** Revendedores agora é Clientes › Lojistas (cadastros do site e do ERP juntos). Link antigo continua funcionando. */
export default function Page() {
  redirect("/app/clientes?tipo=lojistas");
}
