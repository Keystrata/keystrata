import WebSocket from "ws";
import os from "node:os";
import { keccak256, toHex } from "viem";
import type { PrivateKeyAccount } from "viem/accounts";
import { PROTOCOL_VERSION, ServerMessage, doneText, registerChallengeText, type ModelSet, type WorkerMessage } from "@wi/protocol";
import type { Adapter } from "./adapters.js";

export interface WorkerOptions {
  url: string;
  identity: PrivateKeyAccount;
  adapters: Adapter[];
  name?: string;
  devWallet?: `0x${string}`;
  rescanMs?: number;
  log?: (msg: string) => void;
}

/** Runs one connection lifecycle with automatic reconnect (exponential backoff + jitter). */
export class Worker {
  private ws: WebSocket | null = null;
  private stopped = false;
  private backoff = 1_000;
  private models: ModelSet = { chat: [], image: [], video: [] };
  private running = new Map<string, AbortController>();
  private rescanTimer?: NodeJS.Timeout;
  private log: (m: string) => void;

  /** which adapter serves "kind:model", filled by detect() */
  private owner = new Map<string, Adapter>();

  constructor(private o: WorkerOptions) {
    this.log = o.log ?? ((m) => console.log(m));
  }

  async detect(): Promise<ModelSet> {
    const m: ModelSet = { chat: [], image: [], video: [] };
    this.owner.clear();
    for (const a of this.o.adapters)
      for (const name of await a.detect().catch(() => [] as string[])) {
        if (this.owner.has(`${a.kind}:${name}`)) continue; // first backend that offers a model serves it
        this.owner.set(`${a.kind}:${name}`, a);
        m[a.kind].push(name);
      }
    return m;
  }

  async start() {
    this.models = await this.detect();
    this.connect();
  }

  stop() {
    this.stopped = true;
    if (this.rescanTimer) clearInterval(this.rescanTimer);
    for (const c of this.running.values()) c.abort();
    this.ws?.close();
  }

  private send(m: WorkerMessage) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
  }

  private connect() {
    const ws = new WebSocket(this.o.url, { maxPayload: 16 * 1024 * 1024 });
    this.ws = ws;
    ws.on("message", (raw) => void this.onMessage(raw.toString()));
    ws.on("close", (code) => {
      if (this.rescanTimer) clearInterval(this.rescanTimer);
      for (const c of this.running.values()) c.abort();
      this.running.clear();
      if (this.stopped) return;
      if (code === 4001) {
        this.log("the network refused this worker; not reconnecting");
        this.stopped = true;
        return;
      }
      const wait = this.backoff + Math.floor(Math.random() * 500);
      this.backoff = Math.min(this.backoff * 2, 60_000);
      this.log(`disconnected; retrying in ${Math.round(wait / 1000)}s`);
      setTimeout(() => this.connect(), wait);
    });
    ws.on("error", (e) => this.log(`connection error: ${e.message}`));
  }

  private async onMessage(raw: string) {
    let msg: ServerMessage;
    try {
      const r = ServerMessage.safeParse(JSON.parse(raw));
      if (!r.success) return;
      msg = r.data;
    } catch {
      return;
    }
    switch (msg.type) {
      case "hello": {
        const signature = await this.o.identity.signMessage({ message: registerChallengeText(msg.challenge) });
        this.send({
          type: "register",
          protocolVersion: PROTOCOL_VERSION,
          workerAddress: this.o.identity.address,
          signature,
          devWallet: this.o.devWallet,
          name: this.o.name ?? os.hostname(),
          models: this.models,
          maxConcurrency: 1,
          version: "0.1.0",
        });
        return;
      }
      case "registered":
        this.backoff = 1_000;
        this.log(`online as ${this.o.identity.address}; serving ${[...this.models.chat, ...this.models.image, ...this.models.video].join(", ")}`);
        this.rescanTimer = setInterval(() => void this.rescan(), this.o.rescanMs ?? 30_000);
        return;
      case "error":
        if (msg.jobId) return;
        this.log(`network refused: ${msg.code} — ${msg.message}`);
        if (msg.code === "not_enrolled")
          this.log(`enroll this worker key in the web app: ${this.o.identity.address}`);
        return;
      case "cancel":
        this.running.get(msg.jobId)?.abort();
        return;
      case "job":
        await this.runJob(msg);
        return;
    }
  }

  private async rescan() {
    const next = await this.detect();
    if (JSON.stringify(next) === JSON.stringify(this.models)) return;
    this.models = next;
    this.send({ type: "models", models: next });
  }

  private async runJob(job: Extract<ServerMessage, { type: "job" }>) {
    // several backends can serve one kind (Ollama, NVIDIA, Anthropic): route by model name
    const adapter = this.owner.get(`${job.kind}:${job.model}`) ?? this.o.adapters.find((a) => a.kind === job.kind);
    if (!adapter) return this.send({ type: "error", jobId: job.jobId, message: "kind not served" });
    const ctrl = new AbortController();
    this.running.set(job.jobId, ctrl);
    let out = "";
    let tokens = 0;
    // prompt content stays in this closure only; nothing is written to disk or logs
    this.log(`job ${job.jobId.slice(0, 8)} · ${job.kind} · ${job.model}`);
    try {
      await adapter.run(
        { model: job.model, messages: job.messages, prompt: job.prompt, seconds: job.seconds },
        {
          token: (text) => {
            out += text;
            tokens++;
            this.send({ type: "token", jobId: job.jobId, text });
          },
          progress: (pct) => this.send({ type: "progress", jobId: job.jobId, pct }),
          media: (kind, b64) => {
            out = b64;
            this.send({ type: kind, jobId: job.jobId, b64 });
          },
        },
        ctrl.signal,
      );
      if (ctrl.signal.aborted) return;
      const resultHash = keccak256(toHex(out));
      const signature = await this.o.identity.signMessage({ message: doneText(job.jobId, resultHash) });
      this.send({ type: "done", jobId: job.jobId, tokensOut: tokens, resultHash, signature });
    } catch (e) {
      if (!ctrl.signal.aborted) this.send({ type: "error", jobId: job.jobId, message: ((e as Error).message ?? "failed").slice(0, 200) });
    } finally {
      this.running.delete(job.jobId);
      out = "";
    }
  }
}
