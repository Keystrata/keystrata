import { createPublicClient, http, parseAbiItem, type PublicClient } from "viem";
import { pricing } from "@wi/config";
import type { Logger } from "pino";
import type { Store } from "./store/types.js";

export const DepositedEvent = parseAbiItem(
  "event Deposited(bytes32 indexed accountId, address indexed payer, address indexed asset, uint256 amount, uint256 usdValueMicro, uint256 toWorkers, uint256 burnedOrReserved, uint256 nonce)",
);

export const creditsForMicroUsd = (micro: bigint) => Number(micro / BigInt(pricing.creditMicroUsd));

/**
 * Lightweight deposit watcher: polls `Deposited` logs up to (head - confirmations) and credits accounts
 * idempotently by (txHash, logIndex). Dev substitute for the Ponder indexer (pending).
 * Reorg handling: only confirmed blocks are read, so a reorg deeper than `confirmations` is the residual risk.
 */
export class DepositWatcher {
  private next: bigint;
  private timer?: NodeJS.Timeout;
  readonly client: PublicClient;

  constructor(
    private opts: { rpcUrl: string; vault: `0x${string}`; startBlock: bigint; confirmations: number; pollMs?: number },
    private store: Store,
    private log: Logger,
  ) {
    this.client = createPublicClient({ transport: http(opts.rpcUrl) });
    this.next = opts.startBlock;
  }

  /** Process everything confirmed so far. Returns number of newly credited deposits. */
  async tick(): Promise<number> {
    const head = await this.client.getBlockNumber();
    const safe = head - BigInt(Math.max(0, this.opts.confirmations - 1));
    if (safe < this.next) return 0;
    const logs = await this.client.getLogs({
      address: this.opts.vault,
      event: DepositedEvent,
      fromBlock: this.next,
      toBlock: safe,
    });
    let n = 0;
    for (const l of logs) {
      const credits = creditsForMicroUsd(l.args.usdValueMicro!);
      const ok = await this.store.creditDeposit({
        txHash: l.transactionHash!,
        logIndex: l.logIndex!,
        chainAccountId: l.args.accountId!,
        credits,
      });
      if (ok) n++;
      else this.log.warn({ tx: l.transactionHash }, "deposit not applied (duplicate or unknown account)");
    }
    this.next = safe + 1n;
    return n;
  }

  start() {
    const loop = async () => {
      try {
        await this.tick();
      } catch (e) {
        this.log.warn({ err: (e as Error).message }, "deposit watcher tick failed");
      }
      this.timer = setTimeout(loop, this.opts.pollMs ?? 4_000);
    };
    void loop();
  }
  stop() {
    if (this.timer) clearTimeout(this.timer);
  }
}
