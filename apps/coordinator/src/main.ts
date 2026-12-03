import { readFileSync } from "node:fs";
import { chainById } from "@wi/config";
import { loadEnv } from "./env.js";
import { createLogger } from "./log.js";
import pg from "pg";
import { MemoryStore } from "./store/memory.js";
import { PgStore } from "./store/pg.js";
import { migrate } from "./db/migrate.js";
import type { Store } from "./store/types.js";
import { buildApp } from "./app.js";
import { DepositWatcher } from "./deposits.js";
import { CanaryRunner } from "./canary.js";

const env = loadEnv();
const log = createLogger(env.LOG_LEVEL);
let store: Store;
if (env.STORE === "pg") {
  const pool = new pg.Pool({ connectionString: env.DATABASE_URL, max: 20 });
  await migrate(pool);
  store = new PgStore(pool);
  log.info("using postgres store");
} else {
  store = new MemoryStore();
  log.warn("using in-memory store (not durable)");
}
const { app, payouts, dispatcher } = await buildApp({ env, store, log });

if (env.CANARY_INTERVAL_MS > 0) {
  new CanaryRunner(dispatcher, store, log).start(env.CANARY_INTERVAL_MS);
  log.info({ intervalMs: env.CANARY_INTERVAL_MS }, "canary jobs enabled");
}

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
