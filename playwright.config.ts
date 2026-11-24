import { defineConfig, devices } from "@playwright/test";

/**
 * Testes de ponta a ponta contra o servidor de PRODUÇÃO (next build + next start)
 * apontado para o banco de testes. Rode com: npm run test:e2e
 */
export default defineConfig({
  testDir: "e2e",
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  reporter: [["list"]],
  use: { baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3100", trace: "retain-on-failure", locale: "pt-BR" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});

