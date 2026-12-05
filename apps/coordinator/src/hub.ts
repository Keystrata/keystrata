import { randomBytes, randomUUID } from "node:crypto";
import type { WebSocket } from "ws";
import { verifyMessage } from "viem";
import { PROTOCOL_VERSION, WorkerMessage, registerChallengeText, type ServerMessage } from "@wi/protocol";
import type { Logger } from "pino";
import type { Dispatcher, WorkerConn } from "./dispatcher.js";
import type { Store } from "./store/types.js";
import { RateLimiter } from "./ratelimit.js";

export interface HubDeps {
  dispatcher: Dispatcher;
  store: Store;
  log: Logger;
  devAutoEnroll: boolean;
  /** lower-cased worker addresses the operator runs; they skip wallet enrollment */
  hostedWorkers?: string[];
}

const REGISTER_TIMEOUT_MS = 10_000;
const msgLimiter = RateLimiter.perMinute(6_000); // ~100 msgs/s per worker (token streaming)

/** Attach the worker protocol to an accepted WebSocket. */
export function attachWorkerSocket(ws: WebSocket, deps: HubDeps) {
  const { dispatcher, store, log, devAutoEnroll, hostedWorkers = [] } = deps;
  const connId = randomUUID();
  const challenge = randomBytes(24).toString("hex");
  let conn: WorkerConn | null = null;

  const send = (m: ServerMessage) => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m));
  };
  const refuse = (code: string, message: string) => {
    send({ type: "error", code, message });
    ws.close(4001, code);
  };

  send({ type: "hello", protocolVersion: PROTOCOL_VERSION, challenge });
  const registerTimer = setTimeout(() => !conn && refuse("register_timeout", "register within 10s"), REGISTER_TIMEOUT_MS);

  ws.on("message", async (raw, isBinary) => {
    if (isBinary) return refuse("bad_frame", "binary frames not accepted");
    if (msgLimiter.take(connId) > 0) return refuse("rate_limited", "too many messages");
    let parsed: WorkerMessage;
    try {
      const r = WorkerMessage.safeParse(JSON.parse(raw.toString()));
      if (!r.success) return send({ type: "error", code: "bad_message", message: "schema validation failed" });
      parsed = r.data;
    } catch {
      return send({ type: "error", code: "bad_json", message: "invalid json" });
    }

    if (!conn) {
      if (parsed.type !== "register") return refuse("not_registered", "register first");
      if (parsed.protocolVersion !== PROTOCOL_VERSION) return refuse("version", `protocol ${PROTOCOL_VERSION} required`);
      const ok = await verifyMessage({
        address: parsed.workerAddress,
        message: registerChallengeText(challenge),
        signature: parsed.signature as `0x${string}`,
      }).catch(() => false);
      if (!ok) return refuse("bad_signature", "challenge signature invalid");

      let binding = await store.workerBinding(parsed.workerAddress);
      if (!binding && devAutoEnroll && parsed.devWallet) {
        binding = await store.bindWorker({ workerAddress: parsed.workerAddress, wallet: parsed.devWallet, name: parsed.name });
      }
      if (!binding && hostedWorkers.includes(parsed.workerAddress.toLowerCase())) {
        binding = await store.bindWorker({ workerAddress: parsed.workerAddress, wallet: parsed.workerAddress, name: parsed.name });
        log.info({ worker: parsed.workerAddress }, "hosted worker bound to its own address");
      }
      if (!binding) return refuse("not_enrolled", "enroll this worker key from the web app first");
      if (binding.banned) return refuse("banned", "worker key is banned");

      clearTimeout(registerTimer);
      const c: WorkerConn = {
        connId,
        address: parsed.workerAddress,
        wallet: binding.wallet,
        name: parsed.name,
        models: parsed.models,
        maxConcurrency: parsed.maxConcurrency,
        reputation: binding.reputation,
        active: new Set(),
        send,
      };
      conn = c;
      send({ type: "registered", workerId: connId });
      dispatcher.addWorker(c);
      return;
    }

    if (parsed.type === "register") return; // duplicate register ignored
    if (parsed.type === "models") return dispatcher.updateModels(connId, parsed.models);
    await dispatcher.onWorkerMessage(connId, parsed);
  });

  ws.on("close", () => {
    clearTimeout(registerTimer);
    if (conn) dispatcher.removeWorker(connId);
  });
  ws.on("error", (err) => log.warn({ err: err.message }, "worker socket error"));
}
