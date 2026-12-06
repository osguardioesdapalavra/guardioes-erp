import { redirect } from "next/navigation";

/** O Consignado agora mora em Pedidos (modalidade Consignação). Link antigo continua funcionando. */
export default function Page() {
  redirect("/app/pedidos?aba=atacado&modalidade=consignacao");
}
