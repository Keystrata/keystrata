import { ponder } from "ponder:registry";
import { claim, deposit, operator, payoutRoot, protocolStats } from "ponder:schema";

const ZERO = "0x0000000000000000000000000000000000000000";

const stats = (db: Parameters<Parameters<typeof ponder.on>[1]>[0]["context"]["db"]) =>
  db
    .insert(protocolStats)
    .values({ id: "global", depositCount: 0, depositedUsdMicro: 0n, toWorkersUsdcMicro: 0n, tokenBurned: 0n, claimedUsdcMicro: 0n })
    .onConflictDoNothing();

ponder.on("CreditVault:Deposited", async ({ event, context }) => {
  const a = event.args;
  await context.db.insert(deposit).values({
    id: `${event.transaction.hash}:${event.log.logIndex}`,
    txHash: event.transaction.hash,
    logIndex: event.log.logIndex,
    accountId: a.accountId,
    payer: a.payer,
    asset: a.asset,
    amount: a.amount,
    usdValueMicro: a.usdValueMicro,
    toWorkers: a.toWorkers,
    burnedOrReserved: a.burnedOrReserved,
    blockNumber: event.block.number,
    timestamp: event.block.timestamp,
  });
  await stats(context.db);
  await context.db.update(protocolStats, { id: "global" }).set((s) => ({
    depositCount: s.depositCount + 1,
    depositedUsdMicro: s.depositedUsdMicro + a.usdValueMicro,
  }));
});

ponder.on("PayoutDistributor:RootPosted", async ({ event, context }) => {
  await context.db.insert(payoutRoot).values({
    epoch: event.args.epoch,
    root: event.args.root,
    totalCumulative: event.args.totalCumulative,
    vetoed: false,
    postedAt: event.block.timestamp,
  });
});

ponder.on("PayoutDistributor:RootVetoed", async ({ event, context }) => {
  await context.db.update(payoutRoot, { epoch: event.args.epoch }).set({ vetoed: true });
});

ponder.on("PayoutDistributor:Claimed", async ({ event, context }) => {
  await context.db.insert(claim).values({
    id: `${event.transaction.hash}:${event.log.logIndex}`,
    wallet: event.args.wallet,
    epoch: event.args.epoch,
    amount: event.args.amount,
    cumulative: event.args.cumulative,
    timestamp: event.block.timestamp,
  });
  await stats(context.db);
  await context.db.update(protocolStats, { id: "global" }).set((s) => ({ claimedUsdcMicro: s.claimedUsdcMicro + event.args.amount }));
});

const op = (db: Parameters<Parameters<typeof ponder.on>[1]>[0]["context"]["db"], wallet: `0x${string}`) =>
  db.insert(operator).values({ wallet, stake: 0n, slashedTotal: 0n, banned: false, keys: 0 }).onConflictDoNothing();

ponder.on("WorkerRegistry:WorkerKeyRegistered", async ({ event, context }) => {
  await op(context.db, event.args.wallet);
  await context.db.update(operator, { wallet: event.args.wallet }).set((o) => ({ keys: o.keys + 1 }));
});
ponder.on("WorkerRegistry:WorkerKeyRevoked", async ({ event, context }) => {
  await op(context.db, event.args.wallet);
  await context.db.update(operator, { wallet: event.args.wallet }).set((o) => ({ keys: Math.max(0, o.keys - 1) }));
});
ponder.on("WorkerRegistry:Staked", async ({ event, context }) => {
  await op(context.db, event.args.wallet);
  await context.db.update(operator, { wallet: event.args.wallet }).set({ stake: event.args.total });
});
ponder.on("WorkerRegistry:Slashed", async ({ event, context }) => {
  await op(context.db, event.args.wallet);
  await context.db
    .update(operator, { wallet: event.args.wallet })
    .set((o) => ({ slashedTotal: o.slashedTotal + event.args.amount, banned: o.banned || event.args.banned }));
});

/** ERC20Burnable.burn emits Transfer(from, 0x0, value): count every burn of the protocol token. */
ponder.on("ProtocolToken:Transfer", async ({ event, context }) => {
  if (event.args.to !== ZERO) return;
  await stats(context.db);
  await context.db.update(protocolStats, { id: "global" }).set((s) => ({ tokenBurned: s.tokenBurned + event.args.value }));
});
