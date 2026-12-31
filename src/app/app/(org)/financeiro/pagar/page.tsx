import { BillsPage, type BillsSP } from "../bills-page";

export const metadata = { title: "Contas a pagar" };

export default async function Page({ searchParams }: { searchParams: Promise<BillsSP> }) {
  return <BillsPage dir="pagar" sp={await searchParams} />;
}
