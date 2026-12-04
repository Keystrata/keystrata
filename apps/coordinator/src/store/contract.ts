/** Behavioural contract every Store implementation must satisfy. Run by memory.test.ts and pg.int.test.ts. */
import { expect, it } from "vitest";
import { createSecretAccount } from "../auth.js";
import type { JobMeta } from "./types.js";
import type { Store } from "./types.js";

const D1 = "2026-12-03";
const D2 = "2026-12-04";
const today = () => new Date().toISOString().slice(0, 10);
const W1 = "0x1111111111111111111111111111111111111111" as const;
const W2 = "0x2222222222222222222222222222222222222222" as const;
const W3 = "0x3333333333333333333333333333333333333333" as const;

export function storeContract(make: () => Promise<Store> | Store) {
  it("uses free credits first and resets them daily", async () => {
    const s = await make();
    const { account } = await createSecretAccount(s, "session");
    expect(await s.balance(account.id, D1)).toEqual({ free: 5, paid: 0 });
    expect(await s.hold(account.id, "j1", 3, D1)).toEqual({ ok: true, fromFree: 3, fromPaid: 0 });
    await s.capture("j1");
    expect((await s.balance(account.id, D1)).free).toBe(2);
    expect((await s.balance(account.id, D2)).free).toBe(5);
  });

  it("refuses holds beyond balance and releases on failure", async () => {
    const s = await make();
    const { account } = await createSecretAccount(s, "session");
    expect((await s.hold(account.id, "j1", 6, D1)).ok).toBe(false);
    await s.hold(account.id, "j2", 5, D1);
    await s.release("j2");
    expect(await s.balance(account.id, D1)).toEqual({ free: 5, paid: 0 });
  });

  it("credits deposits idempotently and refunds paid first on partial capture", async () => {
    const s = await make();
    const { account } = await createSecretAccount(s, "session");
    const d = { txHash: "0xabc", logIndex: 0, chainAccountId: account.chainAccountId, credits: 100 };
    expect(await s.creditDeposit(d)).toBe(true);
    expect(await s.creditDeposit(d)).toBe(false);
    expect(await s.hold(account.id, "j", 8, today())).toEqual({ ok: true, fromFree: 5, fromPaid: 3 });
    expect(await s.capture("j", 5_000)).toEqual({ paidCharged: 0, freeCharged: 4 });
    expect(await s.balance(account.id, today())).toEqual({ free: 1, paid: 100 });
  });

  it("finds accounts by secret hash and chain id", async () => {
    const s = await make();
    const { account } = await createSecretAccount(s, "apikey");
    expect((await s.accountBySecretHash(account.secretHash!))?.id).toBe(account.id);
    expect((await s.accountByChainId(account.chainAccountId.toUpperCase().replace("0X", "0x")))?.id).toBe(account.id);
    expect(await s.creditDeposit({ txHash: "0x1", logIndex: 0, chainAccountId: "0xdead", credits: 1 })).toBe(false);
  });

  it("wallet accounts are created once", async () => {
    const s = await make();
    const a = await s.walletAccount(W1);
    const b = await s.walletAccount(W1);
    expect(a.id).toBe(b.id);
  });

  it("stores job metadata", async () => {
    const s = await make();
    const { account } = await createSecretAccount(s, "session");
    await s.putJob({ id: "8e0b1f8e-0000-4000-8000-000000000001", accountId: account.id, kind: "chat", model: "m", cost: 1, status: "queued", workerAddress: null, tokensOut: 0, createdAt: Date.now(), finishedAt: null });
    await s.updateJob("8e0b1f8e-0000-4000-8000-000000000001", { status: "completed", tokensOut: 9, workerAddress: W1, finishedAt: Date.now() });
    const j = await s.getJob("8e0b1f8e-0000-4000-8000-000000000001");
    expect(j?.status).toBe("completed");
    expect(j?.tokensOut).toBe(9);
    expect(await s.countJobs()).toBeGreaterThanOrEqual(1);
  });

  it("reports a wallet's served jobs and daily earnings", async () => {
    const s = await make();
    const { account } = await createSecretAccount(s, "session");
    const worker = "0x00000000000000000000000000000000000000aa" as const;
    const other = "0x00000000000000000000000000000000000000bb" as const;
    await s.bindWorker({ workerAddress: worker, wallet: W1, name: "rig" });
    const t0 = Date.parse("2026-12-03T10:00:00Z"), t1 = Date.parse("2026-12-04T09:00:00Z");
    const job = (id: string, w: string, status: JobMeta["status"], finishedAt: number) =>
      s.putJob({ id, accountId: account.id, kind: "chat", model: "m", cost: 1, status, workerAddress: w, tokensOut: 1, createdAt: finishedAt - 500, finishedAt });
    await job("8e0b1f8e-0000-4000-8000-0000000000a1", worker, "completed", t0);
    await job("8e0b1f8e-0000-4000-8000-0000000000a2", worker, "completed", t1);
    await job("8e0b1f8e-0000-4000-8000-0000000000a3", worker, "failed", t1);
    await job("8e0b1f8e-0000-4000-8000-0000000000a4", other, "completed", t1);
    await s.accrue(W1, "8e0b1f8e-0000-4000-8000-0000000000a2", 70_000n);

    const h = await s.workerHistory(W1.toUpperCase().replace("0X", "0x"), { sinceMs: t0 - 1, limit: 10 });
    expect(h.jobs.map((j) => j.id)).toEqual(["8e0b1f8e-0000-4000-8000-0000000000a2", "8e0b1f8e-0000-4000-8000-0000000000a1"]);
    expect(h.jobs[0]!.earnedMicro).toBe(70_000n);
    expect(h.jobs[1]!.earnedMicro).toBe(0n);
    expect(h.daily).toEqual([
      { day: "2026-12-03", jobs: 1, earnedMicro: 0n },
      { day: "2026-12-04", jobs: 1, earnedMicro: 70_000n },
    ]);
    expect((await s.workerHistory(W1, { sinceMs: t1, limit: 1 })).jobs).toHaveLength(1);
  });

  it("accrues earnings once per job, case-insensitive wallets", async () => {
    const s = await make();
    await s.accrue("0xAA00000000000000000000000000000000000001", "j1", 70_000n);
    await s.accrue("0xaa00000000000000000000000000000000000001", "j1", 70_000n);
    await s.accrue("0xaa00000000000000000000000000000000000001", "j2", 30_000n);
    expect(await s.earningsOf("0xAa00000000000000000000000000000000000001")).toBe(100_000n);
    expect((await s.cumulativeEarnings()).get("0xaa00000000000000000000000000000000000001")).toBe(100_000n);
  });

  it("single-use nonces", async () => {
    const s = await make();
    await s.putNonce("n-1", 60_000);
    expect(await s.consumeNonce("n-1")).toBe(true);
    expect(await s.consumeNonce("n-1")).toBe(false);
  });

  it("worker binding: no rebinding to another wallet, reputation clamps, ban", async () => {
    const s = await make();
    await s.bindWorker({ workerAddress: W1, wallet: W2, name: "a" });
    await expect(s.bindWorker({ workerAddress: W1, wallet: W3, name: "b" })).rejects.toThrow();
    await s.adjustReputation(W1, +5);
    expect((await s.workerBinding(W1))?.reputation).toBe(1);
    await s.adjustReputation(W1, -0.5);
    expect((await s.workerBinding(W1))?.reputation).toBeCloseTo(0.5);
    await s.setWorkerBanned(W1, true);
    expect((await s.workerBinding(W1))?.banned).toBe(true);
    expect((await s.workersByWallet(W2)).length).toBe(1);
  });

  it("concurrent holds never overspend", async () => {
    const s = await make();
    const { account } = await createSecretAccount(s, "session");
    const results = await Promise.all(Array.from({ length: 20 }, (_, i) => s.hold(account.id, `c${i}`, 1, D1)));
    expect(results.filter((r) => r.ok).length).toBe(5);
    expect(await s.balance(account.id, D1)).toEqual({ free: 0, paid: 0 });
  });
}
