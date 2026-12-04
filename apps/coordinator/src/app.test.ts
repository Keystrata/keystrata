import { afterEach, beforeEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
import { createSiweMessage } from "viem/siwe";
import { registerChallengeText, type ServerMessage } from "@wi/protocol";
import { buildApp } from "./app.js";
import { loadEnv } from "./env.js";
import { createLogger } from "./log.js";
import { MemoryStore } from "./store/memory.js";

const WALLET = privateKeyToAccount("0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d"); // anvil #1

type Behaviour = "answer" | "silent-then-close" | "error";

async function fakeWorker(url: string, opts: { devWallet?: string; behaviour?: Behaviour; models?: string[] } = {}) {
  const key = privateKeyToAccount(generatePrivateKey());
  const ws = new WebSocket(url);
  const received: ServerMessage[] = [];
  const registered = new Promise<void>((resolve, reject) => {
    ws.on("message", async (raw) => {
      const msg = JSON.parse(raw.toString()) as ServerMessage;
      received.push(msg);
      if (msg.type === "hello") {
        ws.send(
          JSON.stringify({
            type: "register",
            protocolVersion: 1,
            workerAddress: key.address,
            signature: await key.signMessage({ message: registerChallengeText(msg.challenge) }),
            devWallet: opts.devWallet,
            name: "test-worker",
            models: { chat: opts.models ?? ["llama3.2:3b"], image: [], video: [] },
            maxConcurrency: 1,
            version: "test",
          }),
        );
      } else if (msg.type === "registered") resolve();
      else if (msg.type === "error" && !msg.jobId) reject(new Error(msg.code));
      else if (msg.type === "job") {
        const b = opts.behaviour ?? "answer";
        if (b === "silent-then-close") return ws.close();
        if (b === "error") return ws.send(JSON.stringify({ type: "error", jobId: msg.jobId, message: "boom" }));
        for (const t of ["hello", " ", "world"]) ws.send(JSON.stringify({ type: "token", jobId: msg.jobId, text: t }));
        ws.send(JSON.stringify({ type: "done", jobId: msg.jobId, tokensOut: 3, resultHash: "0x00", signature: "0x00" }));
      }
    });
    ws.on("close", (code) => reject(new Error(`closed ${code}`)));
  });
  return { ws, key, registered, received };
}

function parseSse(body: string) {
  return body
    .trim()
    .split("\n\n")
    .map((block) => {
      const ev = /event: (.*)/.exec(block)?.[1];
      const data = /data: (.*)/.exec(block)?.[1];
      return { event: ev, data: data ? JSON.parse(data) : null };
    });
}

describe("coordinator app", () => {
  let base: string;
  let wsUrl: string;
  let close: () => Promise<void>;
  let store: MemoryStore;

  beforeEach(async () => {
    store = new MemoryStore();
    const env = loadEnv({ DEV_AUTO_ENROLL: "1", NODE_ENV: "test", LOG_LEVEL: "silent", SIWE_DOMAIN: "localhost:3000" });
    // a stand-in for the chain: WALLET has withdrawn 0.05 USDC once
    const claims = {
      withdrawals: async (w: string) =>
        w.toLowerCase() === WALLET.address.toLowerCase()
          ? [{ txHash: "0xabc" as const, epoch: 1, amountMicro: 50_000n, block: 7n, at: Date.parse("2026-12-04T08:00:00Z") }]
          : [],
    };
    const { app } = await buildApp({ env, store, log: createLogger("silent"), claims });
    await app.listen({ port: 0, host: "127.0.0.1" });
    const addr = app.server.address() as { port: number };
    base = `http://127.0.0.1:${addr.port}`;
    wsUrl = `ws://127.0.0.1:${addr.port}/worker`;
    close = () => app.close();
  });
  afterEach(async () => close());

  const session = async () => ((await (await fetch(`${base}/v1/session`, { method: "POST" })).json()) as { session: string; chainAccountId: string });
  const chat = (s: string, body: object) =>
    fetch(`${base}/v1/chat`, { method: "POST", headers: { "content-type": "application/json", "x-session": s }, body: JSON.stringify(body) });

  it("streams a chat answer from a worker and charges free credits", async () => {
    const w = await fakeWorker(wsUrl, { devWallet: WALLET.address });
    await w.registered;
    const { session: s } = await session();
    const status = await (await fetch(`${base}/v1/status`)).json();
    expect(status.workersOnline).toBe(1);
    expect(status.models.chat).toEqual(["llama3.2:3b"]);

    const res = await chat(s, { model: "llama3.2:3b", messages: [{ role: "user", content: "hi" }] });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const events = parseSse(await res.text());
    expect(events.filter((e) => e.event === "token").map((e) => e.data.text).join("")).toBe("hello world");
    expect(events.at(-1)?.event).toBe("done");

    const credits = await (await fetch(`${base}/v1/credits`, { headers: { "x-session": s } })).json();
    expect(credits.free).toBe(4);
    // free credits do not fund worker earnings
    expect(await store.earningsOf(WALLET.address)).toBe(0n);

    // the status now carries answer times measured from that job, the chain and the live prices
    const after = await (await fetch(`${base}/v1/status`)).json();
    expect(after.answer.samples).toBeGreaterThanOrEqual(1);
    expect(after.answer.totalMs).toBeGreaterThanOrEqual(after.answer.firstTokenMs);
    expect(after.chain).toEqual({ id: 31337, confirmations: 1 });
    expect(after.prices.freeCreditsPerDay).toBe(5);
    w.ws.close();
  });

  it("accrues 70% of paid credits to the worker wallet (non-stream)", async () => {
    const w = await fakeWorker(wsUrl, { devWallet: WALLET.address });
    await w.registered;
    const s = await session();
    await store.creditDeposit({ txHash: "0x1", logIndex: 0, chainAccountId: s.chainAccountId, credits: 10 });
    // burn the 5 free credits first
    for (let i = 0; i < 5; i++) await chat(s.session, { model: "llama3.2:3b", stream: false, messages: [{ role: "user", content: "x" }] });
    const r = await chat(s.session, { model: "llama3.2:3b", stream: false, messages: [{ role: "user", content: "paid" }] });
    const json = await r.json();
    expect(json.text).toBe("hello world");
    expect(json.costCredits).toBe(1);
    // 1 credit = $0.10 -> 70% = 70_000 micro-USDC
    expect(await store.earningsOf(WALLET.address)).toBe(70_000n);
    w.ws.close();
  });

  it("returns 503 when no worker serves the model", async () => {
    const { session: s } = await session();
    const r = await chat(s, { model: "nope", messages: [{ role: "user", content: "hi" }] });
    expect(r.status).toBe(503);
    expect(r.headers.get("content-type")).toContain("application/problem+json");
  });

  it("returns 402 when credits run out", async () => {
    const w = await fakeWorker(wsUrl, { devWallet: WALLET.address, models: ["big:70b"] });
    await w.registered;
    const { session: s } = await session();
    await chat(s, { model: "big:70b", stream: false, messages: [{ role: "user", content: "a" }] }); // 3 credits
    const r = await chat(s, { model: "big:70b", stream: false, messages: [{ role: "user", content: "b" }] });
    expect(r.status).toBe(402);
    expect((await r.json()).priceCredits).toBe(3);
    w.ws.close();
  });

  it("refunds when the worker errors", async () => {
    const w = await fakeWorker(wsUrl, { devWallet: WALLET.address, behaviour: "error" });
    await w.registered;
    const { session: s } = await session();
    const res = await chat(s, { model: "llama3.2:3b", messages: [{ role: "user", content: "hi" }] });
    const events = parseSse(await res.text());
    expect(events.at(-1)).toMatchObject({ event: "error", data: { refunded: true } });
    const credits = await (await fetch(`${base}/v1/credits`, { headers: { "x-session": s } })).json();
    expect(credits.free).toBe(5);
    w.ws.close();
  });

  it("rejects unauthenticated requests and unenrolled workers", async () => {
    const r = await chat("ses_unknown", { model: "m", messages: [{ role: "user", content: "hi" }] });
    expect(r.status).toBe(401);
    const w = await fakeWorker(wsUrl); // no devWallet, not enrolled
    await expect(w.registered).rejects.toThrow(/not_enrolled/);
  });

  it("validates input (prompt too long)", async () => {
    const { session: s } = await session();
    const r = await chat(s, { model: "m", messages: [{ role: "user", content: "x".repeat(2001) }] });
    expect(r.status).toBe(400);
  });

  it("SIWE sign-in, then enroll a worker key and read own stats", async () => {
    const { nonce } = await (await fetch(`${base}/v1/auth/nonce`)).json();
    const message = createSiweMessage({
      address: WALLET.address,
      chainId: 31337,
      domain: "localhost:3000",
      nonce,
      uri: "http://localhost:3000",
      version: "1",
      issuedAt: new Date(),
      expirationTime: new Date(Date.now() + 60_000),
    });
    const signature = await WALLET.signMessage({ message });
    const v = await fetch(`${base}/v1/auth/verify`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message, signature }) });
    expect(v.status).toBe(200);
    const { token } = await v.json();

    // nonce replay must fail
    const replay = await fetch(`${base}/v1/auth/verify`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message, signature }) });
    expect(replay.status).toBe(401);

    const workerKey = privateKeyToAccount(generatePrivateKey());
    const e = await fetch(`${base}/v1/workers/enroll`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ workerAddress: workerKey.address, name: "rig" }),
    });
    expect(e.status).toBe(200);
    const me = await (await fetch(`${base}/v1/workers/me`, { headers: { authorization: `Bearer ${token}` } })).json();
    expect(me.workers[0].workerAddress).toBe(workerKey.address);

    const noAuth = await fetch(`${base}/v1/workers/me`);
    expect(noAuth.status).toBe(401);

    // earnings history: 14 days ending today, served jobs, and withdrawals read from the chain
    const h = await (await fetch(`${base}/v1/workers/me/history`, { headers: { authorization: `Bearer ${token}` } })).json();
    expect(h.daily).toHaveLength(14);
    expect(h.today.day).toBe(new Date().toISOString().slice(0, 10));
    expect(h.withdrawals).toEqual([{ txHash: "0xabc", epoch: 1, amountMicroUsdc: "50000", at: Date.parse("2026-12-04T08:00:00Z") }]);
    expect(h.withdrawnMicroUsdc).toBe("50000");
    expect(BigInt(h.balanceMicroUsdc)).toBe(BigInt(h.earnedMicroUsdc) - 50_000n);
    expect((await fetch(`${base}/v1/workers/me/history`)).status).toBe(401);
  });
});

describe("client IP and proxies", () => {
  const spam = async (app: Awaited<ReturnType<typeof buildApp>>["app"], n: number, remoteAddress: string) => {
    const codes: number[] = [];
    for (let i = 0; i < n; i++) {
      const r = await app.inject({ method: "POST", url: "/v1/session", remoteAddress, headers: { "x-forwarded-for": `198.51.100.${i % 250}` } });
      codes.push(r.statusCode);
    }
    return codes;
  };

  it("ignores X-Forwarded-For from an untrusted peer, so spoofing cannot dodge the per-IP limit", async () => {
    const env = loadEnv({ NODE_ENV: "test", LOG_LEVEL: "silent", TRUST_PROXY: "10.0.0.1" });
    const { app } = await buildApp({ env, store: new MemoryStore(), log: createLogger("silent") });
    const codes = await spam(app, 70, "203.0.113.9");
    expect(codes.filter((c) => c === 429).length).toBeGreaterThan(0);
    await app.close();
  });

  it("honours X-Forwarded-For from a trusted proxy, so users behind it do not share one limit", async () => {
    const env = loadEnv({ NODE_ENV: "test", LOG_LEVEL: "silent", TRUST_PROXY: "10.0.0.1" });
    const { app } = await buildApp({ env, store: new MemoryStore(), log: createLogger("silent") });
    const codes = await spam(app, 70, "10.0.0.1");
    expect(codes.every((c) => c === 200)).toBe(true);
    await app.close();
  });

  it("refuses TRUST_PROXY=true in production", () => {
    expect(() =>
      loadEnv({ NODE_ENV: "production", STORE: "pg", DATABASE_URL: "postgres://x", JWT_SECRET: "x".repeat(40), TRUST_PROXY: "true" }),
    ).toThrow(/TRUST_PROXY/);
  });

  it("refuses anything but Robinhood Chain mainnet in production", () => {
    const prod = { NODE_ENV: "production", STORE: "pg", DATABASE_URL: "postgres://x", JWT_SECRET: "x".repeat(40) };
    const rpc = "https://rpc.mainnet.chain.robinhood.com";
    const file = "/deployments/4663.json";
    expect(() => loadEnv({ ...prod, RPC_URL: rpc, DEPLOYMENTS_FILE: file })).toThrow(/CHAIN_ID=4663/); // default 31337
    expect(() => loadEnv({ ...prod, CHAIN_ID: "46630", RPC_URL: rpc, DEPLOYMENTS_FILE: file })).toThrow(/CHAIN_ID=4663/);
    expect(() => loadEnv({ ...prod, CHAIN_ID: "4663", DEPLOYMENTS_FILE: file })).toThrow(/RPC_URL/); // default is local
    expect(() => loadEnv({ ...prod, CHAIN_ID: "4663", RPC_URL: rpc })).toThrow(/DEPLOYMENTS_FILE/);
    expect(loadEnv({ ...prod, CHAIN_ID: "4663", RPC_URL: rpc, DEPLOYMENTS_FILE: file }).CHAIN_ID).toBe(4663);
  });
});
