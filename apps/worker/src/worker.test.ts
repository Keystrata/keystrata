import { afterEach, describe, expect, it } from "vitest";
import { WebSocketServer, type WebSocket } from "ws";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { keccak256, toHex, verifyMessage } from "viem";
import { doneText, registerChallengeText, WorkerMessage } from "@wi/protocol";
import { Worker } from "./worker.js";
import { mock } from "./adapters.js";
import { loadIdentity } from "./identity.js";

const JOB = "6f1c1a52-5d3b-4a43-9c55-0f6b5b1f6e21";

describe("worker", () => {
  let wss: WebSocketServer | null = null;
  let worker: Worker | null = null;
  afterEach(() => {
    worker?.stop();
    wss?.close();
  });

  it("authenticates with a signed challenge, streams a job and signs the result", async () => {
    const identity = privateKeyToAccount(generatePrivateKey());
    wss = new WebSocketServer({ port: 0 });
    const port = (wss.address() as { port: number }).port;
    const challenge = "abc123";
    const got: WorkerMessage[] = [];

    const finished = new Promise<void>((resolve) => {
      wss!.on("connection", (ws: WebSocket) => {
        ws.send(JSON.stringify({ type: "hello", protocolVersion: 1, challenge }));
        ws.on("message", async (raw) => {
          const m = WorkerMessage.parse(JSON.parse(raw.toString()));
          got.push(m);
          if (m.type === "register") {
            const ok = await verifyMessage({ address: m.workerAddress, message: registerChallengeText(challenge), signature: m.signature });
            expect(ok).toBe(true);
            ws.send(JSON.stringify({ type: "registered", workerId: "w1" }));
            ws.send(JSON.stringify({ type: "job", jobId: JOB, kind: "chat", model: "mock-1b", messages: [{ role: "user", content: "secret" }], deadline: Date.now() + 1e4 }));
          }
          if (m.type === "done") resolve();
        });
      });
    });

    worker = new Worker({ url: `ws://127.0.0.1:${port}`, identity, adapters: [mock("chat")], log: () => {} });
    await worker.start();
    await finished;

    const reg = got.find((m) => m.type === "register");
    expect(reg && reg.type === "register" && reg.models.chat).toEqual(["mock-1b"]);
    const text = got.filter((m) => m.type === "token").map((m) => (m.type === "token" ? m.text : "")).join("");
    expect(text).toContain("received 6 chars");
    expect(text).not.toContain("secret");
    const done = got.find((m) => m.type === "done");
    if (done?.type !== "done") throw new Error("no done");
    expect(done.resultHash).toBe(keccak256(toHex(text)));
    expect(await verifyMessage({ address: identity.address, message: doneText(JOB, done.resultHash), signature: done.signature as `0x${string}` })).toBe(true);
  });

  it("aborts a job on cancel and sends no done", async () => {
    const identity = privateKeyToAccount(generatePrivateKey());
    wss = new WebSocketServer({ port: 0 });
    const port = (wss.address() as { port: number }).port;
    const got: string[] = [];
    wss.on("connection", (ws: WebSocket) => {
      ws.send(JSON.stringify({ type: "hello", protocolVersion: 1, challenge: "c" }));
      ws.on("message", (raw) => {
        const m = JSON.parse(raw.toString());
        got.push(m.type);
        if (m.type === "register") {
          ws.send(JSON.stringify({ type: "registered", workerId: "w1" }));
          ws.send(JSON.stringify({ type: "job", jobId: JOB, kind: "chat", model: "mock-1b", messages: [{ role: "user", content: "x" }], deadline: 0 }));
          setTimeout(() => ws.send(JSON.stringify({ type: "cancel", jobId: JOB })), 50);
        }
      });
    });
    worker = new Worker({ url: `ws://127.0.0.1:${port}`, identity, adapters: [mock("chat")], log: () => {} });
    await worker.start();
    await new Promise((r) => setTimeout(r, 600));
    expect(got).toContain("token");
    expect(got).not.toContain("done");
  });

  it("persists its signing key with restrictive permissions", () => {
    const file = join(mkdtempSync(join(tmpdir(), "wi-")), "worker.json");
    const a = loadIdentity(file);
    const b = loadIdentity(file);
    expect(a.address).toBe(b.address);
    expect(JSON.parse(readFileSync(file, "utf8")).workerKey).toMatch(/^0x[0-9a-f]{64}$/);
    if (process.platform !== "win32") expect(statSync(file).mode & 0o077).toBe(0);
  });
});
