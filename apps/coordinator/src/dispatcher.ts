import { randomUUID } from "node:crypto";
import { limits, pricing } from "@wi/config";
import type { ChatMessage, ClientEvent, JobMessage, ModelSet, ServerMessage, WorkerMessage } from "@wi/protocol";
import type { Logger } from "pino";
import type { Store } from "./store/types.js";

export type Kind = "chat" | "image" | "video";

export interface WorkerConn {
  connId: string;
  address: `0x${string}`;
  wallet: `0x${string}` | null;
  name: string;
  models: ModelSet;
  maxConcurrency: number;
  reputation: number;
  /** set by the canary runner after repeated failed probes; excluded from paid jobs until a probe passes */
  quarantined?: boolean;
  active: Set<string>;
  send(msg: ServerMessage): void;
}

export interface JobInput {
  accountId: string;
  kind: Kind;
  model: string;
  cost: number;
  /** content lives only here, in memory, for the job's lifetime */
  payload: { messages?: ChatMessage[]; prompt?: string; seconds?: number };
}

type Listener = (e: ClientEvent) => void;

export interface ProbeResult {
  ok: boolean;
  reason?: string;
  text: string;
  media: string[];
}

interface LiveJob {
  id: string;
  input: JobInput;
  listener: Listener;
  worker: WorkerConn | null;
  produced: boolean;
  tokensOut: number;
  attempts: number;
  /** when the job was accepted, and when its first output arrived (for the answer-time stats) */
  submittedAt: number;
  firstOutputAt: number | null;
  /** unbilled known-answer probe: never stored, never charged, never requeued */
  canary?: boolean;
  claimTimer?: NodeJS.Timeout;
  heartbeatTimer?: NodeJS.Timeout;
  deadlineTimer?: NodeJS.Timeout;
}

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

const today = () => new Date().toISOString().slice(0, 10);

/**
 * Matches jobs to workers. Queue + live jobs are in memory on this replica (Redis streams are the
 * horizontal-scaling path, pending Docker). Billing: hold on submit, capture on success, release on failure.
 */
export class Dispatcher {
  readonly workers = new Map<string, WorkerConn>();
  private queue: LiveJob[] = [];
  private live = new Map<string, LiveJob>();
  private inFlightByAccount = new Map<string, number>();
  /** durations of the last completed chat jobs: [first output ms, total ms] */
  private recent: [number, number][] = [];

  constructor(
    private store: Store,
    private log: Logger,
  ) {}

  /* ------------------------------------------------------------- introspection */
  modelsOnline(): ModelSet {
    const s = { chat: new Set<string>(), image: new Set<string>(), video: new Set<string>() };
    for (const w of this.workers.values()) {
      w.models.chat.forEach((m) => s.chat.add(m));
      w.models.image.forEach((m) => s.image.add(m));
      w.models.video.forEach((m) => s.video.add(m));
    }
    return { chat: [...s.chat].sort(), image: [...s.image].sort(), video: [...s.video].sort() };
  }
  queueDepth() {
    return this.queue.length;
  }
  /** Median time to the first token and to the full answer over the last completed chat jobs, measured here. */
  answerStats(): { firstTokenMs: number; totalMs: number; samples: number } | null {
    if (this.recent.length === 0) return null;
    const median = (xs: number[]) => {
      const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
      return Math.round(s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2);
    };
    return {
      firstTokenMs: median(this.recent.map((r) => r[0])),
      totalMs: median(this.recent.map((r) => r[1])),
      samples: this.recent.length,
    };
  }

  /* ------------------------------------------------------------- workers */
  addWorker(w: WorkerConn) {
    this.workers.set(w.connId, w);
    this.log.info({ worker: w.address, models: w.models }, "worker online");
    this.pump();
  }
  updateModels(connId: string, models: ModelSet) {
    const w = this.workers.get(connId);
    if (w) {
      w.models = models;
      this.pump();
    }
  }
  removeWorker(connId: string) {
    const w = this.workers.get(connId);
    if (!w) return;
    this.workers.delete(connId);
    for (const jobId of w.active) {
      const job = this.live.get(jobId);
      if (!job) continue;
      if (!job.canary && !job.produced && job.attempts < 2) this.requeue(job);
      else void this.finish(job, "failed", "worker disconnected");
    }
    this.log.info({ worker: w.address }, "worker offline");
  }

  /* ------------------------------------------------------------- jobs */
  async submit(input: JobInput, listener: Listener): Promise<string> {
    const advertised = this.modelsOnline()[input.kind];
    if (!advertised.includes(input.model)) throw new HttpError(503, `no worker serves ${input.model}`);
    if (this.queue.length >= limits.queueGlobalMax) throw new HttpError(503, "network at capacity, retry shortly");
    if ((this.inFlightByAccount.get(input.accountId) ?? 0) >= limits.queuePerAccountInFlight)
      throw new HttpError(429, "too many jobs in flight");

    const id = randomUUID();
    const held = await this.store.hold(input.accountId, id, input.cost, today());
    if (!held.ok) throw new HttpError(402, "insufficient credits", { priceCredits: input.cost, balance: held.balance });

    await this.store.putJob({
      id,
      accountId: input.accountId,
      kind: input.kind,
      model: input.model,
      cost: input.cost,
      status: "queued",
      workerAddress: null,
      tokensOut: 0,
      createdAt: Date.now(),
      finishedAt: null,
    });
    const job: LiveJob = { id, input, listener, worker: null, produced: false, tokensOut: 0, attempts: 0, submittedAt: Date.now(), firstOutputAt: null };
    this.live.set(id, job);
    this.inFlightByAccount.set(input.accountId, (this.inFlightByAccount.get(input.accountId) ?? 0) + 1);
    this.enqueue(job);
    return id;
  }

  private enqueue(job: LiveJob) {
    this.queue.push(job);
    job.claimTimer = setTimeout(() => {
      if (!job.worker) void this.finish(job, "timed_out", "no worker claimed the job in time");
    }, limits.claimTimeoutMs);
    this.pump();
  }

  private requeue(job: LiveJob) {
    this.clearTimers(job);
    job.worker = null;
    void this.store.updateJob(job.id, { status: "queued", workerAddress: null });
    this.enqueue(job);
  }

  /** Assign queued jobs (FIFO) to the best idle worker for each. */
  private pump() {
    for (let i = 0; i < this.queue.length; ) {
      const job = this.queue[i]!;
      const w = this.pickWorker(job.input.kind, job.input.model);
      if (!w) {
        i++;
        continue;
      }
      this.queue.splice(i, 1);
      this.assign(job, w);
    }
  }

  private pickWorker(kind: Kind, model: string): WorkerConn | null {
    let best: WorkerConn | null = null;
    for (const w of this.workers.values()) {
      if (w.active.size >= w.maxConcurrency) continue;
      if (w.quarantined) continue;
      if (!w.models[kind].includes(model)) continue;
      if (!best || w.reputation > best.reputation || (w.reputation === best.reputation && w.active.size < best.active.size))
        best = w;
    }
    return best;
  }

  private assign(job: LiveJob, w: WorkerConn) {
    if (job.claimTimer) clearTimeout(job.claimTimer);
    job.worker = w;
    job.attempts++;
    w.active.add(job.id);
    const timeout = limits.jobTimeoutMs[job.input.kind];
    const deadline = Date.now() + timeout;
    const msg: JobMessage = {
      type: "job",
      jobId: job.id,
      kind: job.input.kind,
      model: job.input.model,
      deadline,
      ...(job.input.kind === "chat"
        ? { messages: job.input.payload.messages }
        : { prompt: job.input.payload.prompt, seconds: job.input.payload.seconds }),
    };
    w.send(msg);
    if (!job.canary) void this.store.updateJob(job.id, { status: "assigned", workerAddress: w.address });
    job.deadlineTimer = setTimeout(() => {
      w.send({ type: "cancel", jobId: job.id });
      void this.finish(job, "timed_out", "job exceeded its time limit");
    }, timeout);
    this.armHeartbeat(job);
  }

  private armHeartbeat(job: LiveJob) {
    if (job.heartbeatTimer) clearTimeout(job.heartbeatTimer);
    // image/video backends may be silent for long stretches; only chat streams are watched tightly
    if (job.input.kind !== "chat") return;
    job.heartbeatTimer = setTimeout(() => {
      const w = job.worker;
      if (!w) return;
      w.send({ type: "cancel", jobId: job.id });
      w.active.delete(job.id);
      if (job.canary) return void this.finish(job, "failed", "worker stalled");
      void this.store.adjustReputation(w.address, -0.05);
      if (!job.produced && job.attempts < 2) this.requeue(job);
      else void this.finish(job, "failed", "worker stalled");
    }, limits.heartbeatTimeoutMs);
  }

  /** Handle a validated message from a worker connection. */
  async onWorkerMessage(connId: string, msg: WorkerMessage) {
    if (msg.type === "register" || msg.type === "models" || msg.type === "pong") return;
    const job = this.live.get(msg.jobId);
    // ignore messages for jobs this worker does not own (stale or spoofed)
    if (!job || job.worker?.connId !== connId) return;
    switch (msg.type) {
      case "token":
        job.produced = true;
        job.firstOutputAt ??= Date.now();
        job.tokensOut++;
        this.armHeartbeat(job);
        if (job.tokensOut === 1 && !job.canary) void this.store.updateJob(job.id, { status: "streaming" });
        job.listener({ event: "token", data: { text: msg.text } });
        break;
      case "progress":
        this.armHeartbeat(job);
        job.listener({ event: "progress", data: { pct: msg.pct } });
        break;
      case "image":
      case "video":
        job.produced = true;
        job.firstOutputAt ??= Date.now();
        job.listener({ event: msg.type, data: { b64: msg.b64 } });
        break;
      case "done":
        if (!job.produced) {
          await this.finish(job, "failed", "worker returned no output");
          return;
        }
        job.tokensOut = Math.max(job.tokensOut, msg.tokensOut);
        await this.finish(job, "completed");
        break;
      case "error":
        await this.finish(job, "failed", "worker error");
        break;
    }
  }

  /**
   * Send an unbilled probe straight to one worker. On the wire it is an ordinary job, so a worker
   * cannot single canaries out for special treatment. Resolves with what the worker produced.
   */
  probe(w: WorkerConn, kind: Kind, model: string, payload: JobInput["payload"]): Promise<ProbeResult> {
    return new Promise((resolve) => {
      if (!this.workers.has(w.connId) || w.active.size >= w.maxConcurrency)
        return resolve({ ok: false, reason: "busy", text: "", media: [] });
      let text = "";
      const media: string[] = [];
      const listener: Listener = (e) => {
        if (e.event === "token") text += e.data.text;
        else if (e.event === "image" || e.event === "video") { if (e.data.b64) media.push(e.data.b64); }
        else if (e.event === "done") resolve({ ok: true, text, media });
        else if (e.event === "error") resolve({ ok: false, reason: e.data.message, text, media });
      };
      const job: LiveJob = {
        id: randomUUID(),
        input: { accountId: "", kind, model, cost: 0, payload },
        listener,
        worker: null,
        produced: false,
        tokensOut: 0,
        submittedAt: Date.now(),
        firstOutputAt: null,
        attempts: 1, // never requeued onto another worker
        canary: true,
      };
      this.live.set(job.id, job);
      this.assign(job, w);
    });
  }

  /** User-initiated cancel. Queued: full refund. Running: charged (worker already spent compute). */
  async cancel(jobId: string, accountId: string) {
    const job = this.live.get(jobId);
    if (!job || job.input.accountId !== accountId) return false;
    job.worker?.send({ type: "cancel", jobId });
    await this.finish(job, "cancelled");
    return true;
  }

  private clearTimers(job: LiveJob) {
    for (const t of [job.claimTimer, job.heartbeatTimer, job.deadlineTimer]) if (t) clearTimeout(t);
  }

  private async finish(job: LiveJob, status: "completed" | "failed" | "timed_out" | "cancelled", reason?: string) {
    if (!this.live.delete(job.id)) return; // already finished
    this.clearTimers(job);
    this.queue = this.queue.filter((j) => j !== job);
    job.worker?.active.delete(job.id);
    if (job.canary) {
      // the canary runner scores the outcome; nothing is billed or persisted
      if (status === "completed") job.listener({ event: "done", data: { jobId: job.id, costCredits: 0 } });
      else job.listener({ event: "error", data: { message: reason ?? status, refunded: true } });
      job.input.payload = {};
      this.pump();
      return;
    }
    const n = (this.inFlightByAccount.get(job.input.accountId) ?? 1) - 1;
    if (n <= 0) this.inFlightByAccount.delete(job.input.accountId);
    else this.inFlightByAccount.set(job.input.accountId, n);

    let costCredits = 0;
    const charge = status === "completed" || (status === "cancelled" && job.worker !== null && job.produced);
    if (charge) {
      const bps = status === "completed" ? 10_000 : pricing.cancelCaptureBps;
      const { paidCharged, freeCharged } = await this.store.capture(job.id, bps);
      costCredits = paidCharged + freeCharged;
      const w = job.worker!;
      if (w.wallet && paidCharged > 0) {
        // only paid credits fund worker earnings; free credits are a marketing cost
        const micro = (BigInt(paidCharged) * BigInt(pricing.creditMicroUsd) * BigInt(pricing.workerBps)) / 10_000n;
        await this.store.accrue(w.wallet, job.id, micro);
      }
      if (status === "completed") await this.store.adjustReputation(w.address, +0.01);
    } else {
      await this.store.release(job.id);
      if (job.worker && status === "failed") await this.store.adjustReputation(job.worker.address, -0.05);
    }
    const finishedAt = Date.now();
    if (status === "completed" && job.input.kind === "chat") {
      this.recent.push([(job.firstOutputAt ?? finishedAt) - job.submittedAt, finishedAt - job.submittedAt]);
      if (this.recent.length > 50) this.recent.shift();
    }
    await this.store.updateJob(job.id, { status, tokensOut: job.tokensOut, finishedAt });
    // drop content references immediately
    job.input.payload = {};

    if (status === "completed" || status === "cancelled") job.listener({ event: "done", data: { jobId: job.id, costCredits } });
    else job.listener({ event: "error", data: { message: reason ?? status, refunded: true } });
    this.pump();
  }
}
