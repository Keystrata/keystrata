import { z } from "zod";
import { MAINNET_CHAIN_ID } from "@wi/config";

const Env = z.object({
  PORT: z.coerce.number().default(4010),
  HOST: z.string().default("127.0.0.1"),
  /** HMAC secret for JWTs. Required outside tests/dev. */
  JWT_SECRET: z.string().min(32).default("dev-only-secret-change-me-dev-only-secret"),
  /** Comma-separated browser origins allowed for credentialed routes. */
  CORS_ORIGINS: z.string().default("http://localhost:3000"),
  /** SIWE domain and chain the coordinator accepts. */
  SIWE_DOMAIN: z.string().default("localhost:3000"),
  CHAIN_ID: z.coerce.number().default(31337),
  RPC_URL: z.string().default("http://127.0.0.1:8545"),
  /** Path to deployments/<chainId>.json; enables the deposit watcher when set. */
  DEPLOYMENTS_FILE: z.string().optional(),
  /** Dev only: accept `devWallet` from worker register messages without enrollment. */
  DEV_AUTO_ENROLL: z
    .string()
    .optional()
    .transform((v) => v === "1"),
  /** memory (dev/tests) | pg (needs DATABASE_URL) */
  STORE: z.enum(["memory", "pg"]).default("memory"),
  DATABASE_URL: z.string().optional(),
  /**
   * Which peers may set X-Forwarded-For (per-IP rate limits key on the client IP it carries).
   * "loopback" (default) trusts only local processes such as the bundled web proxy; set the load
   * balancer / web server addresses as a comma-separated IP or CIDR list in production. "true" trusts
   * everyone, which lets any client pick its own IP: refused in production.
   */
  TRUST_PROXY: z.string().default("loopback"),
  /**
   * Free-only launch: run without Keystrata's contracts (no deposit watcher, no paid credits). Visitors use
   * the daily free credits only. Turn it off once deployments/4663.json exists.
   */
  FREE_ONLY: z
    .string()
    .optional()
    .transform((v) => v === "1"),
  /**
   * Comma-separated worker key addresses run by the operator (for example the hosted NVIDIA/Anthropic
   * worker). They connect without wallet enrollment and are bound to their own address.
   */
  HOSTED_WORKERS: z
    .string()
    .default("")
    .transform((v) => v.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean)),
  /** canary probes: interval in ms, 0 disables */
  CANARY_INTERVAL_MS: z.coerce.number().default(0),
  LOG_LEVEL: z.string().default("info"),
  NODE_ENV: z.string().default("development"),
});
export type Env = z.infer<typeof Env>;

/** Fastify trustProxy value for TRUST_PROXY. */
export function trustProxyOption(v: string): boolean | string[] {
  const s = v.trim();
  if (s === "true") return true;
  if (s === "" || s === "false") return false;
  return s.split(",").map((x) => x.trim()).filter(Boolean);
}

export function loadEnv(src: Record<string, string | undefined> = process.env): Env {
  const env = Env.parse(src);
  if (env.NODE_ENV === "production") {
    if (env.JWT_SECRET.startsWith("dev-only")) throw new Error("JWT_SECRET must be set in production");
    if (env.DEV_AUTO_ENROLL) throw new Error("DEV_AUTO_ENROLL is forbidden in production");
    if (env.STORE !== "pg") throw new Error("production requires STORE=pg");
    if (env.TRUST_PROXY.trim() === "true") throw new Error("TRUST_PROXY=true is forbidden in production; list the proxy addresses");
    // Production runs on Robinhood Chain mainnet only: never on the local anvil chain or a local RPC.
    if (env.CHAIN_ID !== MAINNET_CHAIN_ID) throw new Error(`production requires CHAIN_ID=${MAINNET_CHAIN_ID} (Robinhood Chain mainnet)`);
    if (/^https?:\/\/(127\.0\.0\.1|localhost|0\.0\.0\.0)(:|\/|$)/.test(env.RPC_URL)) throw new Error("production requires a mainnet RPC_URL, not a local one");
    if (!env.DEPLOYMENTS_FILE && !env.FREE_ONLY) throw new Error("production requires DEPLOYMENTS_FILE (deployments/4663.json) for the deposit watcher");
  }
  if (env.STORE === "pg" && !env.DATABASE_URL) throw new Error("STORE=pg requires DATABASE_URL");
  return env;
}
