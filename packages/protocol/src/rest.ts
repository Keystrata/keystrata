import { z } from "zod";
import { limits } from "@wi/config";

export const Address = z
  .string()
  .regex(/^0x[a-fA-F0-9]{40}$/, "invalid EVM address") as unknown as z.ZodType<`0x${string}`, z.ZodTypeDef, string>;
export const Hex32 = z.string().regex(/^0x[a-fA-F0-9]{64}$/);

export const ChatMessage = z.object({
  role: z.enum(["system", "user", "assistant"]),
  content: z.string().max(limits.promptMaxChars * 12),
});
export type ChatMessage = z.infer<typeof ChatMessage>;

export const ChatRequest = z
  .object({
    model: z.string().min(1).max(128),
    messages: z.array(ChatMessage).min(1).max(limits.conversationMaxMessages),
    stream: z.boolean().default(true),
  })
  .superRefine((v, ctx) => {
    const last = v.messages.at(-1);
    if (last && last.content.length > limits.promptMaxChars)
      ctx.addIssue({ code: "custom", message: `prompt exceeds ${limits.promptMaxChars} chars` });
    const total = v.messages.reduce((n, m) => n + m.content.length, 0);
    if (total > limits.conversationMaxChars)
      ctx.addIssue({ code: "custom", message: `conversation exceeds ${limits.conversationMaxChars} chars` });
  });
export type ChatRequest = z.infer<typeof ChatRequest>;

export const GenerateRequest = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("image"),
    model: z.string().min(1).max(128),
    prompt: z.string().min(1).max(limits.promptMaxChars),
    stream: z.boolean().default(true),
  }),
  z.object({
    kind: z.literal("video"),
    model: z.string().min(1).max(128),
    prompt: z.string().min(1).max(limits.promptMaxChars),
    seconds: z.union([z.literal(5), z.literal(8), z.literal(10)]),
    stream: z.boolean().default(true),
  }),
]);
export type GenerateRequest = z.infer<typeof GenerateRequest>;

export const SiweVerifyRequest = z.object({ message: z.string().max(4096), signature: z.string() });

/** Bind a worker key (its EVM address) to the SIWE-authenticated wallet. */
export const EnrollWorkerRequest = z.object({
  workerAddress: Address,
  name: z.string().max(64).default("worker"),
});

export const StatusResponse = z.object({
  workersOnline: z.number(),
  models: z.object({ chat: z.array(z.string()), image: z.array(z.string()), video: z.array(z.string()) }),
  queueDepth: z.number(),
  totalJobs: z.number(),
  /** medians over the last completed chat jobs, measured by the coordinator; null until one completes */
  answer: z.object({ firstTokenMs: z.number(), totalMs: z.number(), samples: z.number() }).nullable(),
  chain: z.object({ id: z.number(), confirmations: z.number().nullable() }),
  prices: z.object({
    creditUsd: z.number(),
    chat: z.object({ small: z.number(), medium: z.number(), large: z.number() }),
    image: z.number(),
    video: z.record(z.string(), z.number()),
    workerBps: z.number(),
    burnBps: z.number(),
    freeCreditsPerDay: z.number(),
  }),
  balance: z.object({ free: z.number(), paid: z.number() }).nullable(),
});
export type StatusResponse = z.infer<typeof StatusResponse>;

/** RFC 9457 problem+json */
export const Problem = z.object({
  type: z.string().default("about:blank"),
  title: z.string(),
  status: z.number(),
  detail: z.string().optional(),
  priceCredits: z.number().optional(),
});
export type Problem = z.infer<typeof Problem>;

/** SSE event names streamed to clients */
export type ClientEvent =
  | { event: "token"; data: { text: string } }
  | { event: "progress"; data: { pct: number } }
  | { event: "image"; data: { b64?: string; url?: string } }
  | { event: "video"; data: { b64?: string; url?: string } }
  | { event: "error"; data: { message: string; refunded: boolean } }
  | { event: "done"; data: { jobId: string; costCredits: number } };
