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
import { ClaimReader } from "./claims.js";

const env = loadEnv();
const log = createLogger(env.LOG_LEVEL);
let store: Store;
if (env.STORE === "pg") {
  const pool = new pg.Pool({ connectionString: env.DATABASE_URL, max: 20 });
  // An idle client dropped by the server (Postgres restart, failover) emits 'error' on the pool; without a
  // listener Node treats it as uncaught and the whole coordinator exits. The pool discards that client and
  // opens a new one on the next query, so logging is enough.
  pool.on("error", (err) => log.warn({ err: err.message }, "postgres dropped an idle connection"));
  await migrate(pool);
  store = new PgStore(pool);
  log.info("using postgres store");
} else {
  store = new MemoryStore();
  log.warn("using in-memory store (not durable)");
}
type Deployments = { chainId: number; vault: `0x${string}`; usdc: `0x${string}`; distributor?: `0x${string}`; startBlock: number };
const deployments: Deployments | null = env.DEPLOYMENTS_FILE ? (JSON.parse(readFileSync(env.DEPLOYMENTS_FILE, "utf8")) as Deployments) : null;
// worker withdrawals are read from the distributor's Claimed events
const claims = deployments?.distributor
  ? new ClaimReader({ rpcUrl: env.RPC_URL, distributor: deployments.distributor, startBlock: BigInt(deployments.startBlock) })
  : undefined;
const { app, payouts, dispatcher } = await buildApp({ env, store, log, claims });

if (env.CANARY_INTERVAL_MS > 0) {
  new CanaryRunner(dispatcher, store, log).start(env.CANARY_INTERVAL_MS);
  log.info({ intervalMs: env.CANARY_INTERVAL_MS }, "canary jobs enabled");
}

if (deployments) {
  const d = deployments;
  const chain = chainById(env.CHAIN_ID);
  if (d.chainId !== chain.chainId) throw new Error(`${env.DEPLOYMENTS_FILE} is for chain ${d.chainId}, CHAIN_ID is ${chain.chainId}`);
  const pinned = chain.stablecoin.address;
  if (pinned && d.usdc.toLowerCase() !== pinned.toLowerCase()) {
    throw new Error(`vault stablecoin ${d.usdc} is not the official ${chain.stablecoin.symbol} ${pinned}`);
  }
  const watcher = new DepositWatcher(
    { rpcUrl: env.RPC_URL, vault: d.vault, startBlock: BigInt(d.startBlock), confirmations: chain.confirmations },
    store,
    log,
  );
  watcher.start();
  log.info({ vault: d.vault }, "deposit watcher started");
}

// build a payout epoch every hour (root posting is an operator action)
setInterval(() => void payouts.buildNext(), 3_600_000).unref();

await app.listen({ port: env.PORT, host: env.HOST });
