import { config } from "dotenv";
import { migrate } from "../../scripts/migrate";

export default async function setup() {
  config({ path: ".env.local", quiet: true });
  config({ quiet: true });
  const owner = process.env.TEST_DATABASE_OWNER_URL;
  if (!owner) throw new Error("Defina TEST_DATABASE_OWNER_URL para rodar os testes.");
  await migrate(owner, () => {});
}

