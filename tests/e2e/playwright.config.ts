import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end: real coordinator (in-memory store) + real Next.js web app + a mock worker.
 * Ports are offset (4210/3210) so this never collides with a `pnpm dev` stack on 4010/3000.
 * No chain is needed: these specs cover the anonymous free-credit path only.
 */
const API_PORT = 4210;
const WEB_PORT = 3210;
export const API = `http://127.0.0.1:${API_PORT}`;

export default defineConfig({
  testDir: "./specs",
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? "github" : "list",
  globalSetup: "./global-setup.ts",
  use: { baseURL: `http://127.0.0.1:${WEB_PORT}`, trace: "retain-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    {
      command: "node --import tsx src/main.ts",
      cwd: "../../apps/coordinator",
      url: `${API}/healthz`,
      env: { PORT: String(API_PORT), HOST: "127.0.0.1", DEV_AUTO_ENROLL: "1", STORE: "memory", LOG_LEVEL: "warn" },
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: `pnpm exec next dev -p ${WEB_PORT}`,
      cwd: "../../apps/web",
      url: `http://127.0.0.1:${WEB_PORT}/`,
      env: { COORDINATOR_URL: API },
      reuseExistingServer: false,
      timeout: 180_000,
    },
  ],
});
