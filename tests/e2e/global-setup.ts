import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const API = "http://127.0.0.1:4210";
// anvil account #1 — a well-known public test address, used only as the dev payout wallet
const DEV_WALLET = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";

/** Start one mock worker against the e2e coordinator and wait until its models are advertised. */
export default async function globalSetup() {
  const home = mkdtempSync(join(tmpdir(), "wi-e2e-worker-"));
  const worker = spawn(process.execPath, ["--import", "tsx", "src/cli.ts", "--mock", "--dev-wallet", DEV_WALLET], {
    cwd: resolve(import.meta.dirname, "../../apps/worker"),
    env: { ...process.env, COORDINATOR_URL: "ws://127.0.0.1:4210/worker", WI_WORKER_HOME: home },
    stdio: "ignore",
  });

  const deadline = Date.now() + 30_000;
  for (;;) {
    const s = (await fetch(`${API}/v1/status`).then((r) => r.json())) as { models: { chat: string[] } };
    if (s.models.chat.includes("mock-1b")) break;
    if (Date.now() > deadline) throw new Error("mock worker did not come online");
    await new Promise((r) => setTimeout(r, 250));
  }

  return async () => {
    worker.kill();
    rmSync(home, { recursive: true, force: true });
  };
}
