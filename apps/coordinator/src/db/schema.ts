/**
 * Postgres schema (Drizzle). Production adapter for the `Store` port.
 * Status: schema only. The PgStore adapter + Testcontainers tests are pending until Docker is available.
 *
 * Privacy rule enforced by schema.test.ts: no column may be named like prompt/content/messages/text/output.
 */
import { bigint, boolean, index, integer, jsonb, pgTable, primaryKey, real, text, timestamp, uniqueIndex, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const accounts = pgTable(
  "accounts",
  {
    id: text("id").primaryKey(),
    kind: text("kind", { enum: ["session", "apikey", "wallet"] }).notNull(),
    secretHash: text("secret_hash"),
    chainAccountId: text("chain_account_id").notNull(),
    wallet: text("wallet"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("accounts_secret_hash_uq").on(t.secretHash),
    uniqueIndex("accounts_chain_account_uq").on(t.chainAccountId),
    uniqueIndex("accounts_wallet_uq").on(t.wallet),
  ],
);

export const creditBalances = pgTable(
  "credit_balances",
  {
    accountId: text("account_id").primaryKey().references(() => accounts.id),
    free: integer("free").notNull(),
    freeDay: text("free_day").notNull(),
    paid: integer("paid").notNull(),
  },
  (t) => [check("free_nonneg", sql`${t.free} >= 0`), check("paid_nonneg", sql`${t.paid} >= 0`)],
);

export const creditHolds = pgTable("credit_holds", {
  jobId: text("job_id").primaryKey(),
  accountId: text("account_id").notNull().references(() => accounts.id),
  fromFree: integer("from_free").notNull(),
  fromPaid: integer("from_paid").notNull(),
});

export const creditLedger = pgTable(
  "credit_ledger",
  {
    id: bigint("id", { mode: "bigint" }).primaryKey().generatedAlwaysAsIdentity(),
    accountId: text("account_id").notNull().references(() => accounts.id),
    delta: integer("delta").notNull(),
    reason: text("reason", { enum: ["deposit", "hold", "capture", "release", "partial_release", "free_grant"] }).notNull(),
    ref: text("ref").notNull(),
    at: timestamp("at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("ledger_account_idx").on(t.accountId)],
);

export const deposits = pgTable(
  "deposits",
  {
    txHash: text("tx_hash").notNull(),
    logIndex: integer("log_index").notNull(),
    chainAccountId: text("chain_account_id").notNull(),
    asset: text("asset").notNull(),
    amount: text("amount").notNull(),
    usdValueMicro: text("usd_value_micro").notNull(),
    credits: integer("credits").notNull(),
    block: bigint("block", { mode: "bigint" }).notNull(),
    status: text("status", { enum: ["pending", "credited", "reorged"] }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.txHash, t.logIndex] })],
);

export const jobs = pgTable(
  "jobs",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull().references(() => accounts.id),
    kind: text("kind", { enum: ["chat", "image", "video"] }).notNull(),
    model: text("model").notNull(),
    cost: integer("cost").notNull(),
    status: text("status").notNull(),
    workerAddress: text("worker_address"),
    tokensOut: integer("tokens_out").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [index("jobs_account_idx").on(t.accountId), index("jobs_worker_idx").on(t.workerAddress)],
);

export const workers = pgTable("workers", {
  workerAddress: text("worker_address").primaryKey(),
  wallet: text("wallet").notNull(),
  name: text("name").notNull(),
  banned: boolean("banned").notNull().default(false),
  reputation: real("reputation").notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const earningsAccruals = pgTable("earnings_accruals", {
  jobId: text("job_id").primaryKey(),
  wallet: text("wallet").notNull(),
  amountMicroUsdc: bigint("amount_micro_usdc", { mode: "bigint" }).notNull(),
});

export const payoutEpochs = pgTable("payout_epochs", {
  epoch: integer("epoch").primaryKey(),
  root: text("root").notNull(),
  totalCumulative: text("total_cumulative").notNull(),
  txHash: text("tx_hash"),
  status: text("status", { enum: ["built", "posted", "vetoed"] }).notNull(),
  leaves: jsonb("leaves").notNull(),
});

export const siweNonces = pgTable("siwe_nonces", {
  nonce: text("nonce").primaryKey(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});
