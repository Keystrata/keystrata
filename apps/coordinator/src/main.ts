import { readFileSync } from "node:fs";
import { chainById } from "@wi/config";
import { loadEnv } from "./env.js";
import { createLogger } from "./log.js";
import { MemoryStore } from "./store/memory.js";
import { buildApp } from "./app.js";
import { DepositWatcher } from "./deposits.js";

const env = loadEnv();
const log = createLogger(env.LOG_LEVEL);
// TODO(docker): swap for PgStore once Postgres is available
const store = new MemoryStore();
const { app, payouts } = await buildApp({ env, store, log });

if (env.DEPLOYMENTS_FILE) {
  const d = JSON.parse(readFileSync(env.DEPLOYMENTS_FILE, "utf8")) as { vault: `0x${string}`; startBlock: number };
  const watcher = new DepositWatcher(
    { rpcUrl: env.RPC_URL, vault: d.vault, startBlock: BigInt(d.startBlock), confirmations: chainById(env.CHAIN_ID).confirmations },
    store,
    log,
  );
  watcher.start();
  log.info({ vault: d.vault }, "deposit watcher started");
}

// build a payout epoch every hour (root posting is an operator action)
setInterval(() => void payouts.buildNext(), 3_600_000).unref();

await app.listen({ port: env.PORT, host: env.HOST });
