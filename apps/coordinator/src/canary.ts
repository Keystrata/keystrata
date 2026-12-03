import { randomBytes } from "node:crypto";
import type { Logger } from "pino";
import type { Dispatcher, Kind, ProbeResult, WorkerConn } from "./dispatcher.js";
import type { Store } from "./store/types.js";

/**
 * Canary jobs: unbilled known-answer probes sent to idle workers on a timer. On the wire they are
 * ordinary jobs. A worker that keeps failing them (wrong answer, empty output, stall, error) loses
 * reputation and, after `quarantineAfter` failures in a row, stops receiving paid jobs until it passes
 * a probe again. Video models are not probed: a probe would cost the operator minutes of GPU time.
 *
 * Logs carry the worker address, model and verdict only, never the probe text or the output.
 */

export interface CanaryOutcome {
  worker: `0x${string}`;
  model: string;
  kind: Kind;
  verdict: "pass" | "fail" | "skipped";
  reason?: string;
}

interface Probe {
  kind: Kind;
  model: string;
  payload: { messages?: { role: "user"; content: string }[]; prompt?: string };
  check(r: ProbeResult): string | null; // null = pass, else the failure reason
}

const PASS_DELTA = 0.02;
const FAIL_DELTA = -0.1;

export function chatProbe(model: string, nonce = randomBytes(4).toString("hex")): Probe {
  const content = `Reply with only this code and nothing else: ${nonce}`;
  return {
    kind: "chat",
    model,
    payload: { messages: [{ role: "user", content }] },
    check(r) {
      const out = r.text.trim();
      if (!out) return "empty output";
      // the mock adapter cannot follow instructions; it reports how many characters it received
      if (model.startsWith("mock-")) return out.includes(`received ${content.length} chars`) ? null : "wrong answer";
      return out.toLowerCase().includes(nonce) ? null : "wrong answer";
    },
  };
}

const MAGIC: [string, number[]][] = [
  ["png", [0x89, 0x50, 0x4e, 0x47]],
  ["jpeg", [0xff, 0xd8, 0xff]],
  ["webp", [0x52, 0x49, 0x46, 0x46]],
];

export function imageProbe(model: string): Probe {
  return {
    kind: "image",
    model,
    payload: { prompt: "a red cube on a white table, studio light" },
    check(r) {
      const b64 = r.media[0];
      if (!b64) return "no image";
      const head = Buffer.from(b64.slice(0, 16), "base64");
      return MAGIC.some(([, m]) => m.every((b, i) => head[i] === b)) ? null : "not an image";
    },
  };
}

function pickProbe(w: WorkerConn): Probe | null {
  const chat = w.models.chat;
  if (chat.length) return chatProbe(chat[Math.floor(Math.random() * chat.length)]!);
  const image = w.models.image;
  if (image.length) return imageProbe(image[Math.floor(Math.random() * image.length)]!);
  return null;
}

export class CanaryRunner {
  private failStreak = new Map<string, number>();
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private dispatcher: Dispatcher,
    private store: Store,
    private log: Logger,
    private opts: { quarantineAfter: number; makeProbe?: (w: WorkerConn) => Probe | null } = { quarantineAfter: 3 },
  ) {}

  /** Probe every connected worker that has a free slot. */
  async tick(): Promise<CanaryOutcome[]> {
    if (this.running) return [];
    this.running = true;
    try {
      const workers = [...this.dispatcher.workers.values()];
      return await Promise.all(workers.map((w) => this.probeOne(w)));
    } finally {
      this.running = false;
    }
  }

  private async probeOne(w: WorkerConn): Promise<CanaryOutcome> {
    const probe = (this.opts.makeProbe ?? pickProbe)(w);
    if (!probe) return { worker: w.address, model: "", kind: "video", verdict: "skipped", reason: "no probeable model" };
    const base = { worker: w.address, model: probe.model, kind: probe.kind };
    if (w.active.size >= w.maxConcurrency) return { ...base, verdict: "skipped", reason: "busy" };

    const result = await this.dispatcher.probe(w, probe.kind, probe.model, probe.payload);
    if (!result.ok && result.reason === "busy") return { ...base, verdict: "skipped", reason: "busy" };
    const failure = result.ok ? probe.check(result) : (result.reason ?? "failed");
    await this.score(w, failure);
    return failure ? { ...base, verdict: "fail", reason: failure } : { ...base, verdict: "pass" };
  }

  private async score(w: WorkerConn, failure: string | null) {
    const key = w.address.toLowerCase();
    const delta = failure ? FAIL_DELTA : PASS_DELTA;
    w.reputation = Math.max(0, Math.min(1, w.reputation + delta));
    await this.store.adjustReputation(w.address, delta);
    if (!failure) {
      this.log.debug({ worker: w.address }, "canary passed");
      this.failStreak.delete(key);
      if (w.quarantined) {
        w.quarantined = false;
        this.log.info({ worker: w.address }, "canary passed, worker released from quarantine");
      }
      return;
    }
    const streak = (this.failStreak.get(key) ?? 0) + 1;
    this.failStreak.set(key, streak);
    this.log.warn({ worker: w.address, reason: failure, streak }, "canary failed");
    if (streak >= this.opts.quarantineAfter && !w.quarantined) {
      w.quarantined = true;
      this.log.warn({ worker: w.address }, "worker quarantined after repeated canary failures");
    }
  }

  start(intervalMs: number) {
    if (intervalMs <= 0) return;
    this.timer = setInterval(() => void this.tick().catch((e: unknown) => this.log.error({ err: e }, "canary tick failed")), intervalMs);
    this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
  }
}
