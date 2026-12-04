import { randomUUID } from "node:crypto";
import pg from "pg";
import { encodePacked, keccak256 } from "viem";
import { pricing } from "@wi/config";
import type { Account, Balance, HoldResult, JobMeta, Store, WorkerBinding, WorkerHistory } from "./types.js";

type Q = pg.Pool | pg.PoolClient;

const acc = (r: Record<string, unknown>): Account => ({
  id: r.id as string,
  kind: r.kind as Account["kind"],
  secretHash: (r.secret_hash as string) ?? null,
  chainAccountId: r.chain_account_id as `0x${string}`,
  wallet: (r.wallet as `0x${string}`) ?? null,
  createdAt: new Date(r.created_at as string).getTime(),
});
const worker = (r: Record<string, unknown>): WorkerBinding => ({
  workerAddress: r.worker_address as `0x${string}`,
  wallet: r.wallet as `0x${string}`,
  name: r.name as string,
  banned: r.banned as boolean,
  reputation: Number(r.reputation),
  createdAt: new Date(r.created_at as string).getTime(),
});

/**
 * Postgres Store. Money paths (hold/capture/release/deposit) run in transactions with row locks,
 * so concurrent requests on several coordinator replicas cannot double-spend a balance.
 * Addresses are stored lowercase.
 */
export class PgStore implements Store {
  constructor(readonly pool: pg.Pool) {}

  private async tx<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
    const c = await this.pool.connect();
    try {
      await c.query("BEGIN");
      const r = await fn(c);
      await c.query("COMMIT");
      return r;
    } catch (e) {
      await c.query("ROLLBACK");
      throw e;
    } finally {
      c.release();
    }
  }

  async createAccount(a: Omit<Account, "id" | "createdAt">): Promise<Account> {
    const { rows } = await this.pool.query(
      `INSERT INTO accounts (id, kind, secret_hash, chain_account_id, wallet) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
      [randomUUID(), a.kind, a.secretHash, a.chainAccountId.toLowerCase(), a.wallet?.toLowerCase() ?? null],
    );
    return acc(rows[0]);
  }
  private async one(sql: string, args: unknown[]) {
    const { rows } = await this.pool.query(sql, args);
    return rows[0] ? acc(rows[0]) : null;
  }
  accountBySecretHash(h: string) {
    return this.one(`SELECT * FROM accounts WHERE secret_hash=$1`, [h]);
  }
  accountByChainId(c: string) {
    return this.one(`SELECT * FROM accounts WHERE chain_account_id=$1`, [c.toLowerCase()]);
  }
  accountById(id: string) {
    return this.one(`SELECT * FROM accounts WHERE id=$1`, [id]);
  }
  async walletAccount(wallet: `0x${string}`): Promise<Account> {
    const w = wallet.toLowerCase() as `0x${string}`;
    const existing = await this.one(`SELECT * FROM accounts WHERE wallet=$1`, [w]);
    if (existing) return existing;
    const { rows } = await this.pool.query(
      `INSERT INTO accounts (id, kind, secret_hash, chain_account_id, wallet) VALUES ($1,'wallet',NULL,$2,$3)
       ON CONFLICT (wallet) DO UPDATE SET wallet=EXCLUDED.wallet RETURNING *`,
      [randomUUID(), keccak256(encodePacked(["string", "address"], ["wallet:", wallet])).toLowerCase(), w],
    );
    return acc(rows[0]);
  }

  /** Locks (and lazily creates / daily-resets) the balance row. */
  private async lockRow(c: Q, accountId: string, day: string) {
    await c.query(
      `INSERT INTO credit_balances (account_id, free, free_day, paid) VALUES ($1,$2,$3,0) ON CONFLICT (account_id) DO NOTHING`,
      [accountId, pricing.freeCreditsPerDay, day],
    );
    const { rows } = await c.query(`SELECT free, free_day, paid FROM credit_balances WHERE account_id=$1 FOR UPDATE`, [accountId]);
    const r = rows[0] as { free: number; free_day: string; paid: number };
    if (r.free_day !== day) {
      await c.query(`UPDATE credit_balances SET free=$2, free_day=$3 WHERE account_id=$1`, [accountId, pricing.freeCreditsPerDay, day]);
      r.free = pricing.freeCreditsPerDay;
    }
    return r;
  }
  balance(accountId: string, day: string): Promise<Balance> {
    return this.tx(async (c) => {
      const r = await this.lockRow(c, accountId, day);
      return { free: r.free, paid: r.paid };
    });
  }
  hold(accountId: string, jobId: string, amount: number, day: string): Promise<HoldResult> {
    return this.tx(async (c) => {
      const r = await this.lockRow(c, accountId, day);
      if (r.free + r.paid < amount) return { ok: false as const, balance: { free: r.free, paid: r.paid } };
      const fromFree = Math.min(r.free, amount);
      const fromPaid = amount - fromFree;
      await c.query(`UPDATE credit_balances SET free=free-$2, paid=paid-$3 WHERE account_id=$1`, [accountId, fromFree, fromPaid]);
      await c.query(`INSERT INTO credit_holds (job_id, account_id, from_free, from_paid) VALUES ($1,$2,$3,$4)`, [jobId, accountId, fromFree, fromPaid]);
      await c.query(`INSERT INTO credit_ledger (account_id, delta, reason, ref) VALUES ($1,$2,'hold',$3)`, [accountId, -amount, jobId]);
      return { ok: true as const, fromFree, fromPaid };
    });
  }
  capture(jobId: string, bps = 10_000) {
    return this.tx(async (c) => {
      const { rows } = await c.query(`DELETE FROM credit_holds WHERE job_id=$1 RETURNING *`, [jobId]);
      const h = rows[0] as { account_id: string; from_free: number; from_paid: number } | undefined;
      if (!h) return { paidCharged: 0, freeCharged: 0 };
      const total = h.from_free + h.from_paid;
      const refund = total - Math.ceil((total * bps) / 10_000);
      const refundPaid = Math.min(refund, h.from_paid);
      const refundFree = refund - refundPaid;
      if (refund > 0) {
        await c.query(`UPDATE credit_balances SET free=free+$2, paid=paid+$3 WHERE account_id=$1`, [h.account_id, refundFree, refundPaid]);
        await c.query(`INSERT INTO credit_ledger (account_id, delta, reason, ref) VALUES ($1,$2,'partial_release',$3)`, [h.account_id, refund, jobId]);
      }
      await c.query(`INSERT INTO credit_ledger (account_id, delta, reason, ref) VALUES ($1,0,'capture',$2)`, [h.account_id, jobId]);
      return { paidCharged: h.from_paid - refundPaid, freeCharged: h.from_free - refundFree };
    });
  }
  release(jobId: string) {
    return this.tx(async (c) => {
      const { rows } = await c.query(`DELETE FROM credit_holds WHERE job_id=$1 RETURNING *`, [jobId]);
      const h = rows[0] as { account_id: string; from_free: number; from_paid: number } | undefined;
      if (!h) return;
      await c.query(`UPDATE credit_balances SET free=free+$2, paid=paid+$3 WHERE account_id=$1`, [h.account_id, h.from_free, h.from_paid]);
      await c.query(`INSERT INTO credit_ledger (account_id, delta, reason, ref) VALUES ($1,$2,'release',$3)`, [h.account_id, h.from_free + h.from_paid, jobId]);
    });
  }
  creditDeposit(d: { txHash: string; logIndex: number; chainAccountId: string; credits: number }) {
    return this.tx(async (c) => {
      const a = await c.query(`SELECT id FROM accounts WHERE chain_account_id=$1`, [d.chainAccountId.toLowerCase()]);
      const accountId = a.rows[0]?.id as string | undefined;
      if (!accountId) return false;
      const ins = await c.query(
        `INSERT INTO deposits (tx_hash, log_index, chain_account_id, asset, amount, usd_value_micro, credits, block, status)
         VALUES ($1,$2,$3,'','','',$4,0,'credited') ON CONFLICT DO NOTHING`,
        [d.txHash.toLowerCase(), d.logIndex, d.chainAccountId.toLowerCase(), d.credits],
      );
      if (ins.rowCount === 0) return false;
      await this.lockRow(c, accountId, new Date().toISOString().slice(0, 10));
      await c.query(`UPDATE credit_balances SET paid=paid+$2 WHERE account_id=$1`, [accountId, d.credits]);
      await c.query(`INSERT INTO credit_ledger (account_id, delta, reason, ref) VALUES ($1,$2,'deposit',$3)`, [accountId, d.credits, `${d.txHash}:${d.logIndex}`]);
      return true;
    });
  }

  async putJob(j: JobMeta) {
    await this.pool.query(
      `INSERT INTO jobs (id, account_id, kind, model, cost, status, worker_address, tokens_out, created_at, finished_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,to_timestamp($9/1000.0),$10)`,
      [j.id, j.accountId, j.kind, j.model, j.cost, j.status, j.workerAddress, j.tokensOut, j.createdAt, j.finishedAt ? new Date(j.finishedAt) : null],
    );
  }
  async updateJob(id: string, p: Partial<JobMeta>) {
    const map: Record<string, unknown> = {};
    if (p.status !== undefined) map.status = p.status;
    if (p.workerAddress !== undefined) map.worker_address = p.workerAddress;
    if (p.tokensOut !== undefined) map.tokens_out = p.tokensOut;
    if (p.finishedAt !== undefined) map.finished_at = p.finishedAt ? new Date(p.finishedAt) : null;
    const keys = Object.keys(map);
    if (!keys.length) return;
    await this.pool.query(`UPDATE jobs SET ${keys.map((k, i) => `${k}=$${i + 2}`).join(", ")} WHERE id=$1`, [id, ...keys.map((k) => map[k])]);
  }
  async getJob(id: string): Promise<JobMeta | null> {
    const { rows } = await this.pool.query(`SELECT * FROM jobs WHERE id=$1`, [id]);
    const r = rows[0];
    if (!r) return null;
    return {
      id: r.id,
      accountId: r.account_id,
      kind: r.kind,
      model: r.model,
      cost: r.cost,
      status: r.status,
      workerAddress: r.worker_address,
      tokensOut: r.tokens_out,
      createdAt: new Date(r.created_at).getTime(),
      finishedAt: r.finished_at ? new Date(r.finished_at).getTime() : null,
    };
  }
  async countJobs() {
    const { rows } = await this.pool.query(`SELECT count(*)::int AS n FROM jobs WHERE status = 'completed'`);
    return rows[0].n as number;
  }

  async bindWorker(b: Omit<WorkerBinding, "banned" | "reputation" | "createdAt">) {
    const { rows } = await this.pool.query(
      `INSERT INTO workers (worker_address, wallet, name) VALUES ($1,$2,$3)
       ON CONFLICT (worker_address) DO UPDATE SET name=EXCLUDED.name WHERE workers.wallet=EXCLUDED.wallet
       RETURNING *`,
      [b.workerAddress.toLowerCase(), b.wallet.toLowerCase(), b.name],
    );
    if (!rows[0]) throw new Error("worker key already bound to another wallet");
    return worker(rows[0]);
  }
  async workerBinding(addr: string) {
    const { rows } = await this.pool.query(`SELECT * FROM workers WHERE worker_address=$1`, [addr.toLowerCase()]);
    return rows[0] ? worker(rows[0]) : null;
  }
  async workersByWallet(wallet: string) {
    const { rows } = await this.pool.query(`SELECT * FROM workers WHERE wallet=$1 ORDER BY created_at`, [wallet.toLowerCase()]);
    return rows.map(worker);
  }
  async setWorkerBanned(addr: string, banned: boolean) {
    await this.pool.query(`UPDATE workers SET banned=$2 WHERE worker_address=$1`, [addr.toLowerCase(), banned]);
  }
  async adjustReputation(addr: string, delta: number) {
    await this.pool.query(`UPDATE workers SET reputation=LEAST(1, GREATEST(0, reputation+$2)) WHERE worker_address=$1`, [addr.toLowerCase(), delta]);
  }

  async accrue(wallet: string, jobId: string, micro: bigint) {
    await this.pool.query(`INSERT INTO earnings_accruals (job_id, wallet, amount_micro_usdc) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [
      jobId,
      wallet.toLowerCase(),
      micro.toString(),
    ]);
  }
  async cumulativeEarnings() {
    const { rows } = await this.pool.query(`SELECT wallet, sum(amount_micro_usdc)::text AS total FROM earnings_accruals GROUP BY wallet`);
    return new Map(rows.map((r) => [r.wallet as string, BigInt(r.total as string)]));
  }
  async workerHistory(wallet: string, opts: { sinceMs: number; limit: number }): Promise<WorkerHistory> {
    const w = wallet.toLowerCase();
    const served = `FROM jobs j JOIN workers wk ON lower(wk.worker_address) = lower(j.worker_address)
      LEFT JOIN earnings_accruals e ON e.job_id = j.id
      WHERE wk.wallet = $1 AND j.status = 'completed' AND j.finished_at IS NOT NULL`;
    const jobs = await this.pool.query(
      `SELECT j.id, j.kind, j.model, j.finished_at, coalesce(e.amount_micro_usdc, 0)::text AS earned ${served}
       ORDER BY j.finished_at DESC LIMIT $2`,
      [w, opts.limit],
    );
    const daily = await this.pool.query(
      `SELECT to_char(j.finished_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day, count(*)::int AS n,
              coalesce(sum(e.amount_micro_usdc), 0)::text AS earned ${served} AND j.finished_at >= to_timestamp($2 / 1000.0)
       GROUP BY 1 ORDER BY 1`,
      [w, opts.sinceMs],
    );
    return {
      jobs: jobs.rows.map((r) => ({
        id: r.id as string,
        kind: r.kind as JobMeta["kind"],
        model: r.model as string,
        finishedAt: new Date(r.finished_at as string).getTime(),
        earnedMicro: BigInt(r.earned as string),
      })),
      daily: daily.rows.map((r) => ({ day: r.day as string, jobs: r.n as number, earnedMicro: BigInt(r.earned as string) })),
    };
  }
  async earningsOf(wallet: string) {
    const { rows } = await this.pool.query(`SELECT coalesce(sum(amount_micro_usdc),0)::text AS t FROM earnings_accruals WHERE wallet=$1`, [wallet.toLowerCase()]);
    return BigInt(rows[0].t as string);
  }

  async putNonce(n: string, ttlMs: number) {
    await this.pool.query(`INSERT INTO siwe_nonces (nonce, expires_at) VALUES ($1, now() + ($2 || ' milliseconds')::interval)`, [n, String(ttlMs)]);
  }
  async consumeNonce(n: string) {
    const { rows } = await this.pool.query(`DELETE FROM siwe_nonces WHERE nonce=$1 RETURNING expires_at > now() AS live`, [n]);
    return rows[0]?.live === true;
  }
}
