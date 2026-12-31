import { redirect } from "next/navigation";

/** A Formação de preço mudou para Produção (30/12/2026); links antigos continuam funcionando. */
export default function Page() {
  redirect("/app/producao/preco");
}
