import { z } from "zod";
import { Address, ChatMessage } from "./rest.js";

export const PROTOCOL_VERSION = 1;

const jobId = z.string().uuid();
const ModelSet = z.object({
  chat: z.array(z.string().max(128)).max(64),
  image: z.array(z.string().max(128)).max(64),
  video: z.array(z.string().max(128)).max(64),
});
export type ModelSet = z.infer<typeof ModelSet>;

/* ---------------- server -> worker ---------------- */
export const ServerMessage = z.union([
  z.object({ type: z.literal("hello"), protocolVersion: z.number(), challenge: z.string() }),
  z.object({ type: z.literal("registered"), workerId: z.string() }),
  z.object({
    type: z.literal("job"),
    jobId,
    kind: z.enum(["chat", "image", "video"]),
    model: z.string(),
    messages: z.array(ChatMessage).optional(),
    prompt: z.string().optional(),
    seconds: z.number().optional(),
    deadline: z.number(),
  }),
  z.object({ type: z.literal("cancel"), jobId }),
  z.object({ type: z.literal("error"), code: z.string(), message: z.string(), jobId: jobId.optional() }),
]);
export type ServerMessage = z.infer<typeof ServerMessage>;
export type JobMessage = Extract<ServerMessage, { type: "job" }>;

/* ---------------- worker -> server ---------------- */
export const WorkerMessage = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("register"),
    protocolVersion: z.number(),
    pubkey: z.string(),
    /** signature over `${challenge}` by the worker's secp256k1 key (EIP-191) */
    signature: z.string(),
    wallet: Address,
    name: z.string().max(64),
    models: ModelSet,
    maxConcurrency: z.number().int().min(1).max(8).default(1),
    version: z.string().max(32),
  }),
  z.object({ type: z.literal("models"), models: ModelSet }),
  z.object({ type: z.literal("token"), jobId, text: z.string().max(64_000) }),
  z.object({ type: z.literal("progress"), jobId, pct: z.number().min(0).max(100) }),
  z.object({ type: z.literal("image"), jobId, b64: z.string() }),
  z.object({ type: z.literal("video"), jobId, b64: z.string() }),
  z.object({
    type: z.literal("done"),
    jobId,
    tokensOut: z.number().int().nonnegative().default(0),
    resultHash: z.string(),
    signature: z.string(),
  }),
  z.object({ type: z.literal("error"), jobId, message: z.string().max(500) }),
  z.object({ type: z.literal("pong") }),
]);
export type WorkerMessage = z.infer<typeof WorkerMessage>;

/** Message a worker signs to authenticate a WS session. */
export const registerChallengeText = (challenge: string) => `web3-inference worker login\nchallenge: ${challenge}`;
/** Message a worker signs when a job is done (non-repudiation). */
export const doneText = (jobId: string, resultHash: string) => `job ${jobId} result ${resultHash}`;
/** Message the wallet signs to bind a worker key (shown in browser after SIWE). */
export const enrollText = (pubkey: string) => `bind worker key ${pubkey}`;
