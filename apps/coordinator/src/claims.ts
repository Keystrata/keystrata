import { createPublicClient, http, parseAbiItem, type PublicClient } from "viem";

export const ClaimedEvent = parseAbiItem(
  "event Claimed(address indexed wallet, uint256 indexed epoch, uint256 amount, uint256 cumulative)",
);

export interface Withdrawal {
  txHash: `0x${string}`;
  epoch: number;
  amountMicro: bigint;
  block: bigint;
  /** block time in ms */
  at: number;
}

export interface WithdrawalSource {
  withdrawals(wallet: string): Promise<Withdrawal[]>;
}

/**
 * A worker's withdrawals, read from the PayoutDistributor's `Claimed` events. They are the chain's record,
 * so nothing is stored here: each wallet's logs are scanned once from the deployment block, in chunks
 * (public RPCs cap the range of one getLogs call), and later calls only read the new blocks.
 */
export class ClaimReader implements WithdrawalSource {
  private readonly client: PublicClient;
  private cache = new Map<string, { scanned: bigint; items: Withdrawal[] }>();

  constructor(private opts: { rpcUrl: string; distributor: `0x${string}`; startBlock: bigint; chunk?: bigint }) {
    this.client = createPublicClient({ transport: http(opts.rpcUrl) });
  }

  async withdrawals(wallet: string): Promise<Withdrawal[]> {
    const key = wallet.toLowerCase();
    const chunk = this.opts.chunk ?? 50_000n;
    const head = await this.client.getBlockNumber();
    const entry = this.cache.get(key) ?? { scanned: this.opts.startBlock - 1n, items: [] };
    const found: Withdrawal[] = [];
    for (let from = entry.scanned + 1n; from <= head; from += chunk) {
      const to = from + chunk - 1n < head ? from + chunk - 1n : head;
      const logs = await this.client.getLogs({
        address: this.opts.distributor,
        event: ClaimedEvent,
        args: { wallet: key as `0x${string}` },
        fromBlock: from,
        toBlock: to,
      });
      for (const l of logs) {
        const b = await this.client.getBlock({ blockNumber: l.blockNumber });
        found.push({
          txHash: l.transactionHash,
          epoch: Number(l.args.epoch),
          amountMicro: l.args.amount!,
          block: l.blockNumber,
          at: Number(b.timestamp) * 1000,
        });
      }
    }
    // keep the cache only once the whole range was read, so a failed chunk is retried next time
    const next = { scanned: head, items: [...entry.items, ...found] };
    this.cache.set(key, next);
    return [...next.items].sort((a, b) => Number(b.block - a.block));
  }
}
