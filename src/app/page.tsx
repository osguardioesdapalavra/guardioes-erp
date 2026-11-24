import { redirect } from "next/navigation";
import { getSession } from "@/server/web/session";

export default async function Home() {
  redirect((await getSession()) ? "/app" : "/entrar");
}

