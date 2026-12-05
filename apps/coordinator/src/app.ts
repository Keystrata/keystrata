import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import cors from "@fastify/cors";
import websocket from "@fastify/websocket";
import { chainById, limits, priceFor, pricing } from "@wi/config";
import { ChatRequest, EnrollWorkerRequest, GenerateRequest, SiweVerifyRequest, type ClientEvent } from "@wi/protocol";
import type { Logger } from "pino";
import type { z, ZodTypeAny } from "zod";
import { trustProxyOption, type Env } from "./env.js";
import type { Account, Store } from "./store/types.js";
import { Dispatcher, HttpError } from "./dispatcher.js";
import type { WithdrawalSource } from "./claims.js";
import { attachWorkerSocket } from "./hub.js";
import { AuthError, SiweAuth, accountFromSecret, createSecretAccount } from "./auth.js";
import { RateLimiter } from "./ratelimit.js";
import { PayoutBook } from "./payouts.js";

export interface AppDeps {
  env: Env;
  store: Store;
  log: Logger;
  siwe?: SiweAuth;
  /** worker withdrawals from the chain; absent when no deployment is configured */
  claims?: WithdrawalSource;
}

const today = () => new Date().toISOString().slice(0, 10);
const confirmationsFor = (id: number) => {
  try {
    return chainById(id).confirmations;
  } catch {
    return null;
  }
};

export async function buildApp({ env, store, log, siwe: siweOverride, claims }: AppDeps) {
  const app = Fastify({
    loggerInstance: log,
    bodyLimit: 256 * 1024,
    trustProxy: trustProxyOption(env.TRUST_PROXY),
  });
  const dispatcher = new Dispatcher(store, log);
  const siwe = siweOverride ?? new SiweAuth(store, env.JWT_SECRET, env.SIWE_DOMAIN, env.CHAIN_ID);
  const payouts = new PayoutBook(store);
  const accountLimiter = RateLimiter.perMinute(limits.requestsPerMinutePerAccount);
  const ipLimiter = RateLimiter.perMinute(limits.requestsPerMinutePerIp);
  const keyLimiter = new RateLimiter(limits.newKeysPerHourPerIp, limits.newKeysPerHourPerIp / 3_600_000);

  const origins = env.CORS_ORIGINS.split(",").map((s) => s.trim());
  await app.register(cors, { origin: origins, credentials: true });
  await app.register(websocket, { options: { maxPayload: limits.wsMaxMessageBytes } });

  app.addHook("onSend", async (_req, reply, payload) => {
    reply.header("x-content-type-options", "nosniff");
    reply.header("referrer-policy", "no-referrer");
    reply.header("cache-control", "no-store");
    reply.removeHeader("x-powered-by");
    return payload;
  });

  // RFC 9457 problem+json
  app.setErrorHandler((err: Error & { statusCode?: number }, _req, reply) => {
    const status = err instanceof HttpError ? err.status : err instanceof AuthError ? 401 : (err.statusCode ?? 500);
    const extra = err instanceof HttpError ? err.extra : {};
    if (status >= 500) log.error({ err: err.message }, "unhandled error");
    reply
      .status(status)
      .type("application/problem+json")
      .send({ type: "about:blank", title: status >= 500 ? "internal error" : err.message, status, ...extra });
  });

  const parse = <S extends ZodTypeAny>(schema: S, body: unknown): z.output<S> => {
    const r = schema.safeParse(body);
    if (!r.success) throw new HttpError(400, r.error.issues.map((i) => i.message).join("; "));
    return r.data;
  };

  const ipGate = (req: FastifyRequest) => {
    const wait = ipLimiter.take(`ip:${req.ip}`);
    if (wait) throw new HttpError(429, "rate limited", { retryAfterMs: wait });
  };

  /** session cookie, x-session header, or Bearer sk_ key */
  const resolveAccount = async (req: FastifyRequest): Promise<Account | null> => {
    const auth = req.headers.authorization;
    const bearer = auth?.startsWith("Bearer ") ? auth.slice(7) : undefined;
    const secret = (req.headers["x-session"] as string | undefined) ?? (bearer?.startsWith("sk_") ? bearer : undefined);
    return accountFromSecret(store, secret);
  };
  const requireAccount = async (req: FastifyRequest) => {
    ipGate(req);
    const acc = await resolveAccount(req);
    if (!acc) throw new HttpError(401, "missing or unknown session/api key");
    const wait = accountLimiter.take(`acc:${acc.id}`);
    if (wait) throw new HttpError(429, "rate limited", { retryAfterMs: wait });
    return acc;
  };
  const requireWallet = async (req: FastifyRequest) => {
    ipGate(req);
    const auth = req.headers.authorization;
    const wallet = await siwe.walletFromJwt(auth?.startsWith("Bearer ey") ? auth.slice(7) : undefined);
    if (!wallet) throw new HttpError(401, "sign in with ethereum required");
    return wallet;
  };

  /* --------------------------------------------------------------------- identity */
  app.post("/v1/session", async (req) => {
    ipGate(req);
    const { secret, account } = await createSecretAccount(store, "session");
    return { session: secret, chainAccountId: account.chainAccountId };
  });

  app.post("/v1/keys", async (req) => {
    const wait = keyLimiter.take(`keys:${req.ip}`);
    if (wait) throw new HttpError(429, "key creation rate limited", { retryAfterMs: wait });
    const { secret, account } = await createSecretAccount(store, "apikey");
    return { key: secret, chainAccountId: account.chainAccountId, prices: pricingView() };
  });

  app.get("/v1/auth/nonce", async (req) => {
    ipGate(req);
    return { nonce: await siwe.nonce() };
  });
  app.post("/v1/auth/verify", async (req) => {
    ipGate(req);
    const body = parse(SiweVerifyRequest, req.body);
    const { token, address } = await siwe.verify(body.message, body.signature as `0x${string}`);
    return { token, address, expiresIn: limits.jwtTtlSec };
  });

  /* --------------------------------------------------------------------- discovery */
  const pricingView = () => ({
    creditUsd: pricing.creditMicroUsd / 1e6,
    chat: pricing.chat,
    image: pricing.image,
    video: pricing.video,
    workerBps: pricing.workerBps,
    burnBps: pricing.burnBps,
    freeCreditsPerDay: pricing.freeCreditsPerDay,
  });

  app.get("/v1/status", async (req) => {
    ipGate(req);
    const acc = await resolveAccount(req);
    return {
      workersOnline: dispatcher.workers.size,
      models: dispatcher.modelsOnline(),
      queueDepth: dispatcher.queueDepth(),
      totalJobs: await store.countJobs(),
      answer: dispatcher.answerStats(),
      chain: { id: env.CHAIN_ID, confirmations: confirmationsFor(env.CHAIN_ID) },
      prices: pricingView(),
      balance: acc ? await store.balance(acc.id, today()) : null,
    };
  });
  app.get("/v1/pricing", async () => pricingView());

  app.get("/v1/credits", async (req) => {
    const acc = await requireAccount(req);
    return { ...(await store.balance(acc.id, today())), chainAccountId: acc.chainAccountId };
  });

  /* --------------------------------------------------------------------- jobs */
  const runJob = async (
    req: FastifyRequest,
    reply: FastifyReply,
    acc: Account,
    input: Parameters<Dispatcher["submit"]>[0],
    stream: boolean,
  ) => {
    if (stream) {
      let jobId: string | null = null;
      const events: ClientEvent[] = [];
      let open = false;
      const write = (e: ClientEvent) => {
        if (!open) return void events.push(e);
        reply.raw.write(`event: ${e.event}\ndata: ${JSON.stringify(e.data)}\n\n`);
        if (e.event === "done" || e.event === "error") reply.raw.end();
      };
      jobId = await dispatcher.submit(input, write); // throws 402/429/503 before headers are sent
      reply.hijack();
      reply.raw.writeHead(200, {
        "content-type": "text/event-stream",
        "cache-control": "no-store",
        connection: "keep-alive",
        "x-job-id": jobId,
        "access-control-allow-origin": req.headers.origin && origins.includes(req.headers.origin) ? req.headers.origin : "",
        "access-control-allow-credentials": "true",
      });
      open = true;
      events.splice(0).forEach(write);
      req.raw.on("close", () => {
        if (jobId && !reply.raw.writableEnded) void dispatcher.cancel(jobId, acc.id);
      });
      return;
    }
    // non-streaming: collect
    return new Promise((resolve, reject) => {
      let text = "";
      let media: string | undefined;
      dispatcher
        .submit(input, (e) => {
          if (e.event === "token") text += e.data.text;
          if (e.event === "image" || e.event === "video") media = e.data.b64;
          if (e.event === "error") reject(new HttpError(504, e.data.message, { refunded: e.data.refunded }));
          if (e.event === "done")
            resolve({
              jobId: e.data.jobId,
              model: input.model,
              costCredits: e.data.costCredits,
              ...(input.kind === "chat" ? { text } : input.kind === "image" ? { image_b64: media } : { video_b64: media }),
            });
        })
        .catch(reject);
    });
  };

  app.post("/v1/chat", async (req, reply) => {
    const acc = await requireAccount(req);
    const body = parse(ChatRequest, req.body);
    const cost = priceFor("chat", body.model);
    return runJob(req, reply, acc, { accountId: acc.id, kind: "chat", model: body.model, cost, payload: { messages: body.messages } }, body.stream);
  });

  app.post("/v1/generate", async (req, reply) => {
    const acc = await requireAccount(req);
    const body = parse(GenerateRequest, req.body);
    const seconds = body.kind === "video" ? body.seconds : undefined;
    const cost = priceFor(body.kind, body.model, seconds);
    return runJob(
      req,
      reply,
      acc,
      { accountId: acc.id, kind: body.kind, model: body.model, cost, payload: { prompt: body.prompt, seconds } },
      body.stream,
    );
  });

  app.post<{ Params: { id: string } }>("/v1/jobs/:id/cancel", async (req) => {
    const acc = await requireAccount(req);
    return { cancelled: await dispatcher.cancel(req.params.id, acc.id) };
  });

  /* --------------------------------------------------------------------- deposits */
  app.get("/v1/deposit/intent", async (req) => {
    const acc = await requireAccount(req);
    return {
      chainId: env.CHAIN_ID,
      accountId: acc.chainAccountId,
      creditUsd: pricing.creditMicroUsd / 1e6,
      note: "call CreditVault.depositUsdc(accountId, amount) or depositToken(accountId, amount); credits arrive after confirmations",
    };
  });

  /* --------------------------------------------------------------------- workers (SIWE) */
  app.post("/v1/workers/enroll", async (req) => {
    const wallet = await requireWallet(req);
    const body = parse(EnrollWorkerRequest, req.body);
    try {
      const b = await store.bindWorker({ workerAddress: body.workerAddress, wallet, name: body.name });
      return { workerAddress: b.workerAddress, wallet: b.wallet };
    } catch (e) {
      throw new HttpError(409, (e as Error).message);
    }
  });

  app.get("/v1/workers/me", async (req) => {
    const wallet = await requireWallet(req);
    const workers = await store.workersByWallet(wallet);
    const online = new Set([...dispatcher.workers.values()].map((w) => w.address.toLowerCase()));
    return {
      wallet,
      workers: workers.map((w) => ({ ...w, online: online.has(w.workerAddress.toLowerCase()) })),
      earnedMicroUsdc: (await store.earningsOf(wallet)).toString(),
    };
  });

  const HISTORY_DAYS = 14;
  app.get("/v1/workers/me/history", async (req) => {
    const wallet = await requireWallet(req);
    const dayMs = 86_400_000;
    const since = Math.floor(Date.now() / dayMs) * dayMs - (HISTORY_DAYS - 1) * dayMs; // UTC midnight, 13 days ago
    const h = await store.workerHistory(wallet, { sinceMs: since, limit: 20 });
    const byDay = new Map(h.daily.map((d) => [d.day, d]));
    const daily = Array.from({ length: HISTORY_DAYS }, (_, i) => {
      const day = new Date(since + i * dayMs).toISOString().slice(0, 10);
      const d = byDay.get(day);
      return { day, jobs: d?.jobs ?? 0, earnedMicroUsdc: (d?.earnedMicro ?? 0n).toString() };
    });
    let withdrawals: { txHash: string; epoch: number; amountMicroUsdc: string; at: number }[] | null = null;
    if (claims) {
      try {
        withdrawals = (await claims.withdrawals(wallet)).map((w) => ({ txHash: w.txHash, epoch: w.epoch, amountMicroUsdc: w.amountMicro.toString(), at: w.at }));
      } catch (e) {
        log.warn({ err: (e as Error).message }, "reading withdrawals failed");
      }
    }
    const earned = await store.earningsOf(wallet);
    const withdrawn = (withdrawals ?? []).reduce((s, w) => s + BigInt(w.amountMicroUsdc), 0n);
    return {
      earnedMicroUsdc: earned.toString(),
      // null when the chain could not be read: the page must not show a balance it cannot back
      withdrawnMicroUsdc: withdrawals ? withdrawn.toString() : null,
      balanceMicroUsdc: withdrawals ? (earned - withdrawn).toString() : null,
      today: daily.at(-1)!,
      daily,
      jobs: h.jobs.map((j) => ({ id: j.id, kind: j.kind, model: j.model, finishedAt: j.finishedAt, earnedMicroUsdc: j.earnedMicro.toString() })),
      withdrawals,
    };
  });

  app.get("/v1/workers/me/claim", async (req) => {
    const wallet = await requireWallet(req);
    const c = payouts.claimFor(wallet);
    if (!c) return { claim: null };
    return { claim: { epoch: c.epoch, root: c.root, cumulative: c.cumulative.toString(), proof: c.proof } };
  });

  /* --------------------------------------------------------------------- worker websocket */
  app.register(async (scope) => {
    scope.get("/worker", { websocket: true }, (socket) => {
      attachWorkerSocket(socket, { dispatcher, store, log, devAutoEnroll: env.DEV_AUTO_ENROLL, hostedWorkers: env.HOSTED_WORKERS });
    });
  });

  app.get("/healthz", async () => ({ ok: true }));

  return { app, dispatcher, payouts, siwe };
}
