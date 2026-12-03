import { describe, expect, it } from "vitest";
import { MemoryStore } from "./memory.js";
import { createSecretAccount } from "../auth.js";

const D1 = "2026-12-03";
const D2 = "2026-12-04";

describe("MemoryStore billing", () => {
  it("uses free credits first and resets them daily", async () => {
    const s = new MemoryStore();
    const { account } = await createSecretAccount(s, "session");
    expect(await s.balance(account.id, D1)).toEqual({ free: 5, paid: 0 });
    const h = await s.hold(account.id, "j1", 3, D1);
    expect(h).toEqual({ ok: true, fromFree: 3, fromPaid: 0 });
    await s.capture("j1");
    expect((await s.balance(account.id, D1)).free).toBe(2);
    expect((await s.balance(account.id, D2)).free).toBe(5);
  });

  it("refuses holds beyond balance and releases on failure", async () => {
    const s = new MemoryStore();
    const { account } = await createSecretAccount(s, "session");
    expect((await s.hold(account.id, "j1", 6, D1)).ok).toBe(false);
    await s.hold(account.id, "j2", 5, D1);
    await s.release("j2");
    expect(await s.balance(account.id, D1)).toEqual({ free: 5, paid: 0 });
  });

  it("credits deposits idempotently and spends free before paid", async () => {
    const s = new MemoryStore();
    const { account } = await createSecretAccount(s, "session");
    const d = { txHash: "0xabc", logIndex: 0, chainAccountId: account.chainAccountId, credits: 100 };
    expect(await s.creditDeposit(d)).toBe(true);
    expect(await s.creditDeposit(d)).toBe(false);
    const today = new Date().toISOString().slice(0, 10);
    const h = await s.hold(account.id, "j", 8, today);
    expect(h).toEqual({ ok: true, fromFree: 5, fromPaid: 3 });
    const c = await s.capture("j", 5_000);
    // 4 charged, refund 4 back to paid first
    expect(c).toEqual({ paidCharged: 0, freeCharged: 4 });
    expect(await s.balance(account.id, today)).toEqual({ free: 1, paid: 100 });
  });

  it("ignores deposits for unknown accounts", async () => {
    const s = new MemoryStore();
    expect(await s.creditDeposit({ txHash: "0x1", logIndex: 0, chainAccountId: "0xdead", credits: 1 })).toBe(false);
  });

  it("accrues earnings once per job", async () => {
    const s = new MemoryStore();
    await s.accrue("0xAA", "j1", 70_000n);
    await s.accrue("0xaa", "j1", 70_000n);
    await s.accrue("0xaa", "j2", 30_000n);
    expect(await s.earningsOf("0xAa")).toBe(100_000n);
  });

  it("single-use nonces", async () => {
    const s = new MemoryStore();
    await s.putNonce("n", 1000);
    expect(await s.consumeNonce("n")).toBe(true);
    expect(await s.consumeNonce("n")).toBe(false);
  });

  it("refuses rebinding a worker key to a different wallet", async () => {
    const s = new MemoryStore();
    await s.bindWorker({ workerAddress: "0x1111111111111111111111111111111111111111", wallet: "0x2222222222222222222222222222222222222222", name: "a" });
    await expect(
      s.bindWorker({ workerAddress: "0x1111111111111111111111111111111111111111", wallet: "0x3333333333333333333333333333333333333333", name: "b" }),
    ).rejects.toThrow();
  });
});
