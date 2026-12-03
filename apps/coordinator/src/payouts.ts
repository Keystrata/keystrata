import { StandardMerkleTree } from "@openzeppelin/merkle-tree";
import type { Store } from "./store/types.js";

export interface EpochTree {
  epoch: number;
  root: `0x${string}`;
  totalCumulative: bigint;
  /** wallet(lowercase) -> { cumulative, proof } */
  claims: Map<string, { cumulative: bigint; proof: `0x${string}`[] }>;
}

/**
 * Build the cumulative-earnings Merkle tree. Leaf encoding matches PayoutDistributor:
 * keccak256(bytes.concat(keccak256(abi.encode(address wallet, uint256 cumulative)))) == OZ StandardMerkleTree.
 */
export function buildEpochTree(epoch: number, earnings: Map<string, bigint>): EpochTree | null {
  const entries = [...earnings.entries()].filter(([, v]) => v > 0n).sort(([a], [b]) => (a < b ? -1 : 1));
  if (entries.length === 0) return null;
  // a single-leaf tree has an empty proof; pad with a zero leaf so every proof is non-trivial
  const values: [string, string][] = entries.map(([w, v]) => [w, v.toString()]);
  if (values.length === 1) values.push(["0x0000000000000000000000000000000000000000", "0"]);
  const tree = StandardMerkleTree.of(values, ["address", "uint256"]);
  const claims = new Map<string, { cumulative: bigint; proof: `0x${string}`[] }>();
  for (const [i, [w, v]] of tree.entries()) {
    if (BigInt(v) === 0n) continue;
    claims.set(w.toLowerCase(), { cumulative: BigInt(v), proof: tree.getProof(i) as `0x${string}`[] });
  }
  const total = entries.reduce((n, [, v]) => n + v, 0n);
  return { epoch, root: tree.root as `0x${string}`, totalCumulative: total, claims };
}

/** Keeps built epochs in memory. Posting the root on-chain is done by an operator/multisig (see README). */
export class PayoutBook {
  private epochs: EpochTree[] = [];
  constructor(private store: Store) {}

  async buildNext(): Promise<EpochTree | null> {
    const next = (this.epochs.at(-1)?.epoch ?? 0) + 1;
    const tree = buildEpochTree(next, await this.store.cumulativeEarnings());
    if (tree) this.epochs.push(tree);
    return tree;
  }
  latest() {
    return this.epochs.at(-1) ?? null;
  }
  claimFor(wallet: string) {
    const e = this.latest();
    const c = e?.claims.get(wallet.toLowerCase());
    return e && c ? { epoch: e.epoch, root: e.root, ...c } : null;
  }
}
