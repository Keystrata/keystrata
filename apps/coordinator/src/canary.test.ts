import pino from "pino";
import { describe, expect, it } from "vitest";
import type { ServerMessage } from "@wi/protocol";
import { CanaryRunner, chatProbe, imageProbe } from "./canary.js";
import { Dispatcher, type WorkerConn } from "./dispatcher.js";
import { MemoryStore } from "./store/memory.js";

const log = pino({ level: "silent" });
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

type Behaviour = "honest" | "wrong" | "silent-done" | "error";

/** A fake worker wired to the dispatcher; `behaviour` decides how it answers each job. */
function fakeWorker(d: Dispatcher, address: `0x${string}`, behaviour: { b: Behaviour }, models = { chat: ["llama-test"], image: [], video: [] }) {
  const seen: ServerMessage[] = [];
  const w: WorkerConn = {
    connId: address,
    address,
    wallet: null,
    name: "t",
    models,
    maxConcurrency: 1,
    reputation: 0.5,
    active: new Set(),
    send(msg) {
      seen.push(msg);
      if (msg.type !== "job") return;
      const id = msg.jobId;
      const say = (m: Parameters<Dispatcher["onWorkerMessage"]>[1]) => queueMicrotask(() => void d.onWorkerMessage(address, m));
      const prompt = msg.messages?.at(-1)?.content ?? "";
      const nonce = prompt.split(": ").at(-1) ?? "";
      if (behaviour.b === "error") return say({ type: "error", jobId: id, message: "boom" });
      if (behaviour.b !== "silent-done")
        say({ type: "token", jobId: id, text: behaviour.b === "honest" ? `Sure: ${nonce.toUpperCase()}` : "I cannot help" });
      say({ type: "done", jobId: id, tokensOut: 1, resultHash: "0x00", signature: "0x00" });
    },
  };
  d.addWorker(w);
  return { w, seen };
}

describe("canary probes", () => {
  it("chat probe checks the nonce (case-insensitive) and the mock length answer", () => {
    const p = chatProbe("llama", "deadbeef");
    expect(p.check({ ok: true, text: "DEADBEEF", media: [] })).toBeNull();
    expect(p.check({ ok: true, text: "something else", media: [] })).toBe("wrong answer");
    expect(p.check({ ok: true, text: "  ", media: [] })).toBe("empty output");
    const m = chatProbe("mock-1b", "deadbeef");
    const len = m.payload.messages![0]!.content.length;
    expect(m.check({ ok: true, text: `[mock] received ${len} chars.`, media: [] })).toBeNull();
    expect(m.check({ ok: true, text: `[mock] received 3 chars.`, media: [] })).toBe("wrong answer");
  });

  it("image probe requires real image bytes", () => {
    const p = imageProbe("sd");
    expect(p.check({ ok: true, text: "", media: [PNG] })).toBeNull();
    expect(p.check({ ok: true, text: "", media: [Buffer.from("hello world!").toString("base64")] })).toBe("not an image");
    expect(p.check({ ok: true, text: "", media: [] })).toBe("no image");
  });
});

describe("CanaryRunner", () => {
  it("rewards an honest worker and never bills or stores the probe", async () => {
    const store = new MemoryStore();
    const d = new Dispatcher(store, log);
    const { w, seen } = fakeWorker(d, "0x00000000000000000000000000000000000000a1", { b: "honest" });
    const out = await new CanaryRunner(d, store, log).tick();
    expect(out).toEqual([expect.objectContaining({ verdict: "pass", model: "llama-test" })]);
    expect(w.reputation).toBeCloseTo(0.52);
    expect(w.active.size).toBe(0);
    // on the wire it is a normal job message
    const job = seen.find((m) => m.type === "job");
    expect(job).toMatchObject({ type: "job", kind: "chat", model: "llama-test" });
    expect(Object.keys(job!).sort()).toEqual(["deadline", "jobId", "kind", "messages", "model", "type"]);
    expect(await store.getJob((job as { jobId: string }).jobId)).toBeNull();
  });

  it("quarantines after 3 failures in a row, excludes it from paid jobs, and releases it on a pass", async () => {
    const store = new MemoryStore();
    const d = new Dispatcher(store, log);
    const mode = { b: "wrong" as Behaviour };
    const { w } = fakeWorker(d, "0x00000000000000000000000000000000000000b2", mode);
    const runner = new CanaryRunner(d, store, log);

    const verdicts = [];
    for (const b of ["wrong", "silent-done", "error"] as Behaviour[]) {
      mode.b = b;
      verdicts.push((await runner.tick())[0]!);
    }
    expect(verdicts.map((v) => v.verdict)).toEqual(["fail", "fail", "fail"]);
    expect(verdicts.map((v) => v.reason)).toEqual(["wrong answer", "worker returned no output", "worker error"]);
    expect(w.quarantined).toBe(true);
    expect(w.reputation).toBeCloseTo(0.2);

    // a paid job finds no eligible worker while it is quarantined
    const { id: accountId } = await store.createAccount({ kind: "session", secretHash: "h", chainAccountId: `0x${"11".repeat(32)}`, wallet: null });
    const events: string[] = [];
    await d.submit({ accountId, kind: "chat", model: "llama-test", cost: 1, payload: { messages: [{ role: "user", content: "hi" }] } }, (e) => events.push(e.event));
    expect(w.active.size).toBe(0);

    mode.b = "honest";
    // the queued paid job holds no slot, so the probe goes through and releases the worker
    const after = (await runner.tick())[0]!;
    expect(after.verdict).toBe("pass");
    expect(w.quarantined).toBe(false);
  });

  it("skips busy workers and workers with only video models", async () => {
    const store = new MemoryStore();
    const d = new Dispatcher(store, log);
    const { w } = fakeWorker(d, "0x00000000000000000000000000000000000000c3", { b: "honest" });
    w.active.add("someone-elses-job");
    fakeWorker(d, "0x00000000000000000000000000000000000000d4", { b: "honest" }, { chat: [], image: [], video: ["v"] });
    const out = await new CanaryRunner(d, store, log).tick();
    expect(out.map((o) => o.reason).sort()).toEqual(["busy", "no probeable model"]);
    expect(w.reputation).toBe(0.5);
  });
});
