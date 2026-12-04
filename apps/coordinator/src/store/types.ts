/**
 * Persistence port. `MemoryStore` implements it for dev/tests; a Postgres implementation backed by
 * `db/schema.ts` (`PgStore`, raw SQL) is the production adapter; `contract.ts` runs the same tests on both.
 *
 * IMPORTANT: no method accepts or stores prompt/response content. Only bookkeeping.
 */
export type AccountKind = "session" | "apikey" | "wallet";

export interface Account {
  id: string;
  kind: AccountKind;
  /** sha256(secret) hex, for session/apikey */
  secretHash: string | null;
  /** keccak256(secret) as bytes32, the id users deposit against on-chain */
  chainAccountId: `0x${string}`;
  wallet: `0x${string}` | null;
  createdAt: number;
}

export interface Balance {
  free: number;
  paid: number;
}

export type JobStatus = "queued" | "assigned" | "streaming" | "completed" | "failed" | "timed_out" | "cancelled";

export interface JobMeta {
  id: string;
  accountId: string;
  kind: "chat" | "image" | "video";
  model: string;
  cost: number;
  status: JobStatus;
  workerAddress: string | null;
  tokensOut: number;
  createdAt: number;
  finishedAt: number | null;
}

export interface ServedJob {
  id: string;
  kind: JobMeta["kind"];
  model: string;
  finishedAt: number;
  /** micro-USDC this job accrued to the wallet; 0 when it was paid with free credits */
  earnedMicro: bigint;
}

export interface WorkerHistory {
  /** newest first, at most `limit` */
  jobs: ServedJob[];
  /** one row per UTC day (YYYY-MM-DD) that had completed jobs, since `sinceMs` */
  daily: { day: string; jobs: number; earnedMicro: bigint }[];
}

export interface WorkerBinding {
  workerAddress: `0x${string}`;
  wallet: `0x${string}`;
  name: string;
  banned: boolean;
  reputation: number;
  createdAt: number;
}

export type HoldResult = { ok: true; fromFree: number; fromPaid: number } | { ok: false; balance: Balance };

export interface Store {
  createAccount(a: Omit<Account, "id" | "createdAt">): Promise<Account>;
  accountBySecretHash(hash: string): Promise<Account | null>;
  accountByChainId(chainAccountId: string): Promise<Account | null>;
  accountById(id: string): Promise<Account | null>;
  walletAccount(wallet: `0x${string}`): Promise<Account>;

  balance(accountId: string, day: string): Promise<Balance>;
  /** Atomically reserve `amount` credits for a job (free credits first). */
  hold(accountId: string, jobId: string, amount: number, day: string): Promise<HoldResult>;
  /** Settle a hold. `bps` = share of the hold actually charged (10_000 = full). Returns paid credits charged. */
  capture(jobId: string, bps?: number): Promise<{ paidCharged: number; freeCharged: number }>;
  release(jobId: string): Promise<void>;
  /** Idempotent on (txHash, logIndex). Returns false if already applied. */
  creditDeposit(d: { txHash: string; logIndex: number; chainAccountId: string; credits: number }): Promise<boolean>;

  putJob(j: JobMeta): Promise<void>;
  updateJob(id: string, patch: Partial<JobMeta>): Promise<void>;
  getJob(id: string): Promise<JobMeta | null>;
  /** Jobs that finished with an answer (status completed). */
  countJobs(): Promise<number>;

  bindWorker(b: Omit<WorkerBinding, "banned" | "reputation" | "createdAt">): Promise<WorkerBinding>;
  workerBinding(workerAddress: string): Promise<WorkerBinding | null>;
  workersByWallet(wallet: string): Promise<WorkerBinding[]>;
  setWorkerBanned(workerAddress: string, banned: boolean): Promise<void>;
  adjustReputation(workerAddress: string, delta: number): Promise<void>;

  /** Add micro-USDC earnings for a wallet (idempotent per jobId). */
  accrue(wallet: string, jobId: string, microUsdc: bigint): Promise<void>;
  cumulativeEarnings(): Promise<Map<string, bigint>>;
  earningsOf(wallet: string): Promise<bigint>;
  /** Completed jobs served by the workers bound to `wallet` and their accrued earnings. */
  workerHistory(wallet: string, opts: { sinceMs: number; limit: number }): Promise<WorkerHistory>;

  putNonce(nonce: string, ttlMs: number): Promise<void>;
  /** true if the nonce existed and was unexpired; deletes it either way */
  consumeNonce(nonce: string): Promise<boolean>;
}
