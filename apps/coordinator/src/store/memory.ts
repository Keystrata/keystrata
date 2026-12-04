import { randomUUID } from "node:crypto";
import { pricing } from "@wi/config";
import type { Account, Balance, HoldResult, JobMeta, Store, WorkerBinding, WorkerHistory } from "./types.js";

interface BalanceRow {
  free: number;
  freeDay: string;
  paid: number;
}
interface Hold {
  accountId: string;
  fromFree: number;
  fromPaid: number;
}

/** In-memory Store. Single-threaded JS makes each method atomic. Not durable: dev and tests only. */
export class MemoryStore implements Store {
  private accounts = new Map<string, Account>();
  private bySecret = new Map<string, string>();
  private byChain = new Map<string, string>();
  private byWallet = new Map<string, string>();
  private balances = new Map<string, BalanceRow>();
  private holds = new Map<string, Hold>();
  private deposits = new Set<string>();
  private jobs = new Map<string, JobMeta>();
  private workers = new Map<string, WorkerBinding>();
  private accruals = new Map<string, { wallet: string; amount: bigint }>();
  private nonces = new Map<string, number>();
  /** append-only ledger (bookkeeping only) */
  readonly ledger: { accountId: string; delta: number; reason: string; ref: string; at: number }[] = [];

  async createAccount(a: Omit<Account, "id" | "createdAt">): Promise<Account> {
    const acc: Account = { ...a, id: randomUUID(), createdAt: Date.now() };
    this.accounts.set(acc.id, acc);
    if (acc.secretHash) this.bySecret.set(acc.secretHash, acc.id);
    this.byChain.set(acc.chainAccountId.toLowerCase(), acc.id);
    if (acc.wallet) this.byWallet.set(acc.wallet.toLowerCase(), acc.id);
    return acc;
  }
  async accountBySecretHash(hash: string) {
    const id = this.bySecret.get(hash);
    return id ? (this.accounts.get(id) ?? null) : null;
  }
  async accountByChainId(c: string) {
    const id = this.byChain.get(c.toLowerCase());
    return id ? (this.accounts.get(id) ?? null) : null;
  }
  async accountById(id: string) {
    return this.accounts.get(id) ?? null;
  }
  async walletAccount(wallet: `0x${string}`): Promise<Account> {
    const id = this.byWallet.get(wallet.toLowerCase());
    if (id) return this.accounts.get(id)!;
    const { keccak256, encodePacked } = await import("viem");
    return this.createAccount({
      kind: "wallet",
      secretHash: null,
      wallet,
      chainAccountId: keccak256(encodePacked(["string", "address"], ["wallet:", wallet])),
    });
  }

  private row(accountId: string, day: string): BalanceRow {
    let r = this.balances.get(accountId);
    if (!r) {
      r = { free: pricing.freeCreditsPerDay, freeDay: day, paid: 0 };
      this.balances.set(accountId, r);
    }
    if (r.freeDay !== day) {
      r.free = pricing.freeCreditsPerDay;
      r.freeDay = day;
    }
    return r;
  }
  async balance(accountId: string, day: string): Promise<Balance> {
    const r = this.row(accountId, day);
    return { free: r.free, paid: r.paid };
  }
  async hold(accountId: string, jobId: string, amount: number, day: string): Promise<HoldResult> {
    if (this.holds.has(jobId)) throw new Error("duplicate hold");
    const r = this.row(accountId, day);
    if (r.free + r.paid < amount) return { ok: false, balance: { free: r.free, paid: r.paid } };
    const fromFree = Math.min(r.free, amount);
    const fromPaid = amount - fromFree;
    r.free -= fromFree;
    r.paid -= fromPaid;
    this.holds.set(jobId, { accountId, fromFree, fromPaid });
    this.ledger.push({ accountId, delta: -amount, reason: "hold", ref: jobId, at: Date.now() });
    return { ok: true, fromFree, fromPaid };
  }
  async capture(jobId: string, bps = 10_000) {
    const h = this.holds.get(jobId);
    if (!h) return { paidCharged: 0, freeCharged: 0 };
    this.holds.delete(jobId);
    const total = h.fromFree + h.fromPaid;
    const charged = Math.ceil((total * bps) / 10_000);
    const refund = total - charged;
    // refund paid credits first (they are worth money), free credits after
    const refundPaid = Math.min(refund, h.fromPaid);
    const refundFree = refund - refundPaid;
    const r = this.balances.get(h.accountId)!;
    r.paid += refundPaid;
    r.free += refundFree;
    if (refund > 0) this.ledger.push({ accountId: h.accountId, delta: refund, reason: "partial_release", ref: jobId, at: Date.now() });
    this.ledger.push({ accountId: h.accountId, delta: 0, reason: "capture", ref: jobId, at: Date.now() });
    return { paidCharged: h.fromPaid - refundPaid, freeCharged: h.fromFree - refundFree };
  }
  async release(jobId: string) {
    const h = this.holds.get(jobId);
    if (!h) return;
    this.holds.delete(jobId);
    const r = this.balances.get(h.accountId)!;
    r.free += h.fromFree;
    r.paid += h.fromPaid;
    this.ledger.push({ accountId: h.accountId, delta: h.fromFree + h.fromPaid, reason: "release", ref: jobId, at: Date.now() });
  }
  async creditDeposit(d: { txHash: string; logIndex: number; chainAccountId: string; credits: number }) {
    const key = `${d.txHash.toLowerCase()}:${d.logIndex}`;
    if (this.deposits.has(key)) return false;
    const acc = await this.accountByChainId(d.chainAccountId);
    if (!acc) return false; // unknown account: leave unapplied so it can be retried once the account exists
    this.deposits.add(key);
    const r = this.row(acc.id, new Date().toISOString().slice(0, 10));
    r.paid += d.credits;
    this.ledger.push({ accountId: acc.id, delta: d.credits, reason: "deposit", ref: key, at: Date.now() });
    return true;
  }

  async putJob(j: JobMeta) {
    this.jobs.set(j.id, { ...j });
  }
  async updateJob(id: string, patch: Partial<JobMeta>) {
    const j = this.jobs.get(id);
    if (j) Object.assign(j, patch);
  }
  async getJob(id: string) {
    return this.jobs.get(id) ?? null;
  }
  async countJobs() {
    let n = 0;
    for (const j of this.jobs.values()) if (j.status === "completed") n++;
    return n;
  }

  async bindWorker(b: Omit<WorkerBinding, "banned" | "reputation" | "createdAt">) {
    const key = b.workerAddress.toLowerCase();
    const existing = this.workers.get(key);
    if (existing && existing.wallet.toLowerCase() !== b.wallet.toLowerCase())
      throw new Error("worker key already bound to another wallet");
    const w: WorkerBinding = existing ?? { ...b, banned: false, reputation: 1, createdAt: Date.now() };
    w.name = b.name;
    this.workers.set(key, w);
    return w;
  }
  async workerBinding(addr: string) {
    return this.workers.get(addr.toLowerCase()) ?? null;
  }
  async workersByWallet(wallet: string) {
    return [...this.workers.values()].filter((w) => w.wallet.toLowerCase() === wallet.toLowerCase());
  }
  async setWorkerBanned(addr: string, banned: boolean) {
    const w = this.workers.get(addr.toLowerCase());
    if (w) w.banned = banned;
  }
  async adjustReputation(addr: string, delta: number) {
    const w = this.workers.get(addr.toLowerCase());
    if (w) w.reputation = Math.max(0, Math.min(1, w.reputation + delta));
  }

  async accrue(wallet: string, jobId: string, microUsdc: bigint) {
    if (this.accruals.has(jobId)) return;
    this.accruals.set(jobId, { wallet: wallet.toLowerCase(), amount: microUsdc });
  }
  async cumulativeEarnings() {
    const m = new Map<string, bigint>();
    for (const a of this.accruals.values()) m.set(a.wallet, (m.get(a.wallet) ?? 0n) + a.amount);
    return m;
  }
  async earningsOf(wallet: string) {
    return (await this.cumulativeEarnings()).get(wallet.toLowerCase()) ?? 0n;
  }
  async workerHistory(wallet: string, opts: { sinceMs: number; limit: number }): Promise<WorkerHistory> {
    const w = wallet.toLowerCase();
    const mine = new Set([...this.workers.values()].filter((b) => b.wallet.toLowerCase() === w).map((b) => b.workerAddress.toLowerCase()));
    const served = [...this.jobs.values()]
      .filter((j) => j.status === "completed" && j.finishedAt !== null && j.workerAddress && mine.has(j.workerAddress.toLowerCase()))
      .map((j) => ({ id: j.id, kind: j.kind, model: j.model, finishedAt: j.finishedAt!, earnedMicro: this.accruals.get(j.id)?.amount ?? 0n }))
      .sort((a, b) => b.finishedAt - a.finishedAt);
    const days = new Map<string, { day: string; jobs: number; earnedMicro: bigint }>();
    for (const j of served) {
      if (j.finishedAt < opts.sinceMs) continue;
      const day = new Date(j.finishedAt).toISOString().slice(0, 10);
      const d = days.get(day) ?? { day, jobs: 0, earnedMicro: 0n };
      d.jobs++;
      d.earnedMicro += j.earnedMicro;
      days.set(day, d);
    }
    return { jobs: served.slice(0, opts.limit), daily: [...days.values()].sort((a, b) => a.day.localeCompare(b.day)) };
  }

  async putNonce(n: string, ttlMs: number) {
    this.nonces.set(n, Date.now() + ttlMs);
  }
  async consumeNonce(n: string) {
    const exp = this.nonces.get(n);
    this.nonces.delete(n);
    return exp !== undefined && exp > Date.now();
  }
}
