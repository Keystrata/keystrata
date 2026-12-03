import { index, onchainTable } from "ponder";

/** Every CreditVault deposit. The coordinator reads this table to credit accounts (idempotent by id). */
export const deposit = onchainTable(
  "deposit",
  (t) => ({
    id: t.text().primaryKey(), // `${txHash}:${logIndex}`
    txHash: t.hex().notNull(),
    logIndex: t.integer().notNull(),
    accountId: t.hex().notNull(),
    payer: t.hex().notNull(),
    asset: t.hex().notNull(),
    amount: t.bigint().notNull(),
    usdValueMicro: t.bigint().notNull(),
    toWorkers: t.bigint().notNull(),
    burnedOrReserved: t.bigint().notNull(),
    blockNumber: t.bigint().notNull(),
    timestamp: t.bigint().notNull(),
  }),
  (t) => ({ accountIdx: index().on(t.accountId), blockIdx: index().on(t.blockNumber) }),
);

export const payoutRoot = onchainTable("payout_root", (t) => ({
  epoch: t.bigint().primaryKey(),
  root: t.hex().notNull(),
  totalCumulative: t.bigint().notNull(),
  vetoed: t.boolean().notNull(),
  postedAt: t.bigint().notNull(),
}));

export const claim = onchainTable("claim", (t) => ({
  id: t.text().primaryKey(),
  wallet: t.hex().notNull(),
  epoch: t.bigint().notNull(),
  amount: t.bigint().notNull(),
  cumulative: t.bigint().notNull(),
  timestamp: t.bigint().notNull(),
}));

export const operator = onchainTable("operator", (t) => ({
  wallet: t.hex().primaryKey(),
  stake: t.bigint().notNull(),
  slashedTotal: t.bigint().notNull(),
  banned: t.boolean().notNull(),
  keys: t.integer().notNull(),
}));

/** Single-row protocol totals (id = "global"). */
export const protocolStats = onchainTable("protocol_stats", (t) => ({
  id: t.text().primaryKey(),
  depositCount: t.integer().notNull(),
  depositedUsdMicro: t.bigint().notNull(),
  toWorkersUsdcMicro: t.bigint().notNull(),
  tokenBurned: t.bigint().notNull(),
  claimedUsdcMicro: t.bigint().notNull(),
}));
