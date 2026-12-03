import { describe, expect, it } from "vitest";
import { encodeAbiParameters, keccak256, concat } from "viem";
import { buildEpochTree } from "./payouts.js";

/** Re-implements PayoutDistributor's leaf + OZ MerkleProof (sorted pairs) to prove TS/Solidity compatibility. */
function verify(root: `0x${string}`, wallet: `0x${string}`, cumulative: bigint, proof: `0x${string}`[]) {
  let h = keccak256(keccak256(encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [wallet, cumulative])));
  for (const p of proof) h = BigInt(h) < BigInt(p) ? keccak256(concat([h, p])) : keccak256(concat([p, h]));
  return h === root;
}

describe("payout merkle tree", () => {
  it("produces proofs the contract would accept", () => {
    const e = new Map<string, bigint>([
      ["0x70997970c51812dc3a010c7d01b50e0d17dc79c8", 70_000n],
      ["0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc", 140_000n],
      ["0x90f79bf6eb2c4f870365e785982e1f101e93b906", 7n],
    ]);
    const t = buildEpochTree(1, e)!;
    expect(t.totalCumulative).toBe(210_007n);
    for (const [w, c] of t.claims) expect(verify(t.root, w as `0x${string}`, c.cumulative, c.proof)).toBe(true);
    const first = t.claims.get("0x70997970c51812dc3a010c7d01b50e0d17dc79c8")!;
    expect(verify(t.root, "0x70997970c51812dc3a010c7d01b50e0d17dc79c8", first.cumulative + 1n, first.proof)).toBe(false);
  });

  it("handles a single earner with a non-empty proof", () => {
    const t = buildEpochTree(1, new Map([["0x70997970c51812dc3a010c7d01b50e0d17dc79c8", 5n]]))!;
    const c = t.claims.get("0x70997970c51812dc3a010c7d01b50e0d17dc79c8")!;
    expect(c.proof.length).toBe(1);
    expect(verify(t.root, "0x70997970c51812dc3a010c7d01b50e0d17dc79c8", 5n, c.proof)).toBe(true);
  });

  it("returns null with no earnings", () => {
    expect(buildEpochTree(1, new Map())).toBeNull();
  });
});
