import { config } from "dotenv";
import { afterAll } from "vitest";
import { closeDb } from "@/server/db/client";

config({ path: ".env.local", quiet: true });
config({ quiet: true });
// A aplicação roda nos testes com o MESMO papel restrito da produção (erp_app, sujeito à RLS).
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.MAIL_PROVIDER = "console";
process.env.APP_URL = "http://localhost:3000";

afterAll(async () => { await closeDb(); });

