/**
 * Privacy: prompts, answers, media and session secrets must never reach the database or the logs.
 *
 * Runs the real app on a real Postgres (a throwaway database, see src/test/pg.ts) with logging at `trace`, pushes unique marker
 * strings through every content path (chat, system prompt, image, worker error, cancel, invalid input),
 * then scans every row of every table, the captured log lines and the Postgres server log.
 * Skipped when SKIP_PG=1.
 */
import type { AddressInfo } from "node:net";
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, SKIP_PG, type TestDatabase } from "./test/pg.js";
import pg from "pg";
import WebSocket from "ws";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { registerChallengeText, type ServerMessage } from "@wi/protocol";
import { buildApp } from "./app.js";
import { loadEnv } from "./env.js";
import { createLogger } from "./log.js";
import { migrate } from "./db/migrate.js";
import { PgStore } from "./store/pg.js";

const mark = (tag: string) => `${tag}-${randomBytes(6).toString("hex")}`;

const M = {
  prompt: mark("USERPROMPT"),
  system: mark("SYSTEMPROMPT"),
  reply: mark("WORKERREPLY"),
  imagePrompt: mark("IMAGEPROMPT"),
  errored: mark("ERRPROMPT"),
  cancelled: mark("CANCELPROMPT"),
  invalid: mark("INVALIDPROMPT"),
  workerError: mark("WORKERERRTEXT"),
};
// image bytes: a PNG header followed by a marker, so the base64 is unique and still looks like an image
const IMAGE_B64 = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.from(mark("IMAGEBYTES"))]).toString("base64");

/** Worker that echoes markers back: answers, errors with marker text, or streams slowly (for cancel). */
async function markerWorker(url: string) {
  const key = privateKeyToAccount(generatePrivateKey());
  const ws = new WebSocket(url);
  await new Promise<void>((resolve, reject) => {
    ws.on("message", async (raw) => {
      const msg = JSON.parse(raw.toString()) as ServerMessage;
      if (msg.type === "hello") {
        ws.send(
          JSON.stringify({
            type: "register",
            protocolVersion: 1,
            workerAddress: key.address,
            signature: await key.signMessage({ message: registerChallengeText(msg.challenge) }),
            devWallet: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
            name: "privacy-worker",
            models: { chat: ["m-chat"], image: ["m-img"], video: [] },
            maxConcurrency: 4,
            version: "test",
          }),
        );
      } else if (msg.type === "registered") resolve();
      else if (msg.type === "job") {
        const last = msg.messages?.at(-1)?.content ?? msg.prompt ?? "";
        const send = (m: object) => ws.send(JSON.stringify({ jobId: msg.jobId, ...m }));
        if (last.startsWith("ERRPROMPT")) return send({ type: "error", message: M.workerError });
        if (last.startsWith("CANCELPROMPT")) return send({ type: "token", text: `${M.reply} partial` }); // then stalls
        if (msg.kind === "image") send({ type: "image", b64: IMAGE_B64 });
        else for (const t of [M.reply, " ", "done"]) send({ type: "token", text: t });
        send({ type: "done", tokensOut: 3, resultHash: "0x00", signature: "0x00" });
      }
    });
    ws.on("error", reject);
  });
  return ws;
}

describe.skipIf(SKIP_PG)("privacy: no content at rest or in logs (postgres)", () => {
  let db: TestDatabase;
  let pool: pg.Pool;
  let base: string;
  let worker: WebSocket;
  let close: () => Promise<void>;
  const logLines: string[] = [];
  let session = "";

  beforeAll(async () => {
    db = await createTestDatabase();
    pool = db.pool;
    await migrate(pool);
    const store = new PgStore(pool);
    const log = createLogger("trace", { write: (s: string) => void logLines.push(s) });
    const env = loadEnv({ DEV_AUTO_ENROLL: "1", NODE_ENV: "test", STORE: "pg", DATABASE_URL: db.url });
    const { app } = await buildApp({ env, store, log });
    await app.listen({ port: 0, host: "127.0.0.1" });
    const port = (app.server.address() as AddressInfo).port;
    base = `http://127.0.0.1:${port}`;
    close = () => app.close();
    worker = await markerWorker(`ws://127.0.0.1:${port}/worker`);

    session = ((await (await fetch(`${base}/v1/session`, { method: "POST" })).json()) as { session: string }).session;
    // paid credits so the image (10 credits) runs too; credited the same way a confirmed deposit is
    const acc = await store.accountBySecretHash((await import("./auth.js")).sha256(session));
    await store.creditDeposit({ txHash: "0xprivacy", logIndex: 0, chainAccountId: acc!.chainAccountId, credits: 50 });

    const post = (path: string, body: unknown) =>
      fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json", "x-session": session }, body: JSON.stringify(body) });

    // 1. streamed chat with a system prompt
    const chat = await post("/v1/chat", {
      model: "m-chat",
      messages: [
        { role: "system", content: M.system },
        { role: "user", content: M.prompt },
      ],
    });
    expect(await chat.text()).toContain(M.reply); // the answer did reach the client

    // 2. image, non-streamed
    const img = (await (await post("/v1/generate", { kind: "image", model: "m-img", prompt: M.imagePrompt, stream: false })).json()) as {
      b64?: string;
      images?: string[];
    };
    expect(JSON.stringify(img)).toContain(IMAGE_B64);

    // 3. worker error whose message carries content
    await (await post("/v1/chat", { model: "m-chat", messages: [{ role: "user", content: M.errored }] })).text();

    // 4. cancel mid-stream
    const ctrl = new AbortController();
    const res = await fetch(`${base}/v1/chat`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-session": session },
      body: JSON.stringify({ model: "m-chat", messages: [{ role: "user", content: M.cancelled }] }),
      signal: ctrl.signal,
    });
    const jobId = res.headers.get("x-job-id")!;
    await res.body!.getReader().read(); // first token arrived
    await post(`/v1/jobs/${jobId}/cancel`, {});
    ctrl.abort();

    // 5. invalid input that echoes nothing back
    const bad = await post("/v1/chat", { model: "m-chat", messages: [{ role: "robot", content: M.invalid }] });
    expect(bad.status).toBe(400);
    expect(await bad.text()).not.toContain(M.invalid);

    await new Promise((r) => setTimeout(r, 300)); // let async bookkeeping settle
  }, 60_000);

  afterAll(async () => {
    worker?.close();
    await close?.();
    await db?.drop();
  });

  const secrets = () => ({ ...M, image: IMAGE_B64, session });

  it("stores no content or raw secret in any row of any table", async () => {
    const { rows: tables } = await pool.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'`,
    );
    let dump = "";
    let rowCount = 0;
    for (const { table_name } of tables) {
      const { rows } = await pool.query(`SELECT row_to_json(t)::text AS j FROM "${table_name}" t`);
      rowCount += rows.length;
      dump += rows.map((r) => r.j).join("\n");
    }
    expect(rowCount).toBeGreaterThan(5); // the bookkeeping is there (accounts, jobs, ledger)
    const { rows: jobs } = await pool.query(`SELECT status FROM jobs ORDER BY created_at`);
    expect(jobs.map((j) => j.status).sort()).toEqual(["cancelled", "completed", "completed", "failed"]);
    for (const [name, value] of Object.entries(secrets())) expect(dump, `${name} found in database`).not.toContain(value);
  });

  it("logs no content or raw secret, even at trace level", () => {
    const all = logLines.join("");
    expect(logLines.length).toBeGreaterThan(10);
    expect(all).toContain("/v1/chat"); // requests were logged, so the scan is meaningful
    for (const [name, value] of Object.entries(secrets())) expect(all, `${name} found in logs`).not.toContain(value);
  });

  it("leaves no content in the Postgres server log", async () => {
    // the settings that keep statements and their parameters out of the server log, on any server
    const setting = async (n: string) => (await pool.query<{ v: string }>("SELECT current_setting($1) AS v", [n])).rows[0]!.v;
    expect(await setting("log_statement")).toBe("none");
    expect(await setting("log_min_duration_statement")).toBe("-1");
    expect(await setting("log_parameter_max_length_on_error")).toBe("0");
    // and, where the server's log file can be read, the log itself
    const pgLog = await db.serverLog();
    if (pgLog !== null)
      for (const [name, value] of Object.entries(secrets())) expect(pgLog, `${name} found in postgres log`).not.toContain(value);
  });
});
