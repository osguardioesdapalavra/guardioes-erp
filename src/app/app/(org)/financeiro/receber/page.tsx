import { BillsPage, type BillsSP } from "../bills-page";

export const metadata = { title: "Contas a receber" };

export default async function Page({ searchParams }: { searchParams: Promise<BillsSP> }) {
  return <BillsPage dir="receber" sp={await searchParams} />;
}
