/** Economic + operational parameters. The single source of truth: no magic numbers in app code. */
export const pricing = {
  /** USD value of one credit, in micro-USD (1e-6). 100_000 = $0.10 */
  creditMicroUsd: 100_000,
  freeCreditsPerDay: 5,
  chat: { small: 1, medium: 2, large: 3 } as const,
  image: 10,
  video: { 5: 50, 8: 75, 10: 100 } as Record<number, number>,
  /** basis points of every paid credit */
  workerBps: 7_000,
  burnBps: 3_000,
  minClaimMicroUsdc: 1_000_000,
  /** fraction of tokens produced charged if the user cancels mid-stream (bps) */
  cancelCaptureBps: 10_000,
} as const;

export const limits = {
  requestsPerMinutePerAccount: 20,
  requestsPerMinutePerIp: 60,
  newKeysPerHourPerIp: 5,
  promptMaxChars: 2_000,
  conversationMaxMessages: 40,
  conversationMaxChars: 24_000,
  queueGlobalMax: 200,
  queuePerAccountInFlight: 3,
  claimTimeoutMs: 30_000,
  heartbeatTimeoutMs: 20_000,
  jobTimeoutMs: { chat: 120_000, image: 900_000, video: 1_800_000 },
  wsMaxMessageBytes: 16 * 1024 * 1024,
  sessionTtlMs: 30 * 24 * 3600_000,
  jwtTtlSec: 15 * 60,
} as const;

/**
 * Model tier by parameter count parsed from the model tag (e.g. "llama3.2:3b"). Mixture-of-experts tags
 * name the active parameters after "a" ("nemotron-3.5-lightning-30b-a3b": 30B total, 3B active per token);
 * the active count is what each answer costs to run, so it sets the tier.
 */
export function chatTier(model: string): keyof typeof pricing.chat {
  const m = /-a(\d+(?:\.\d+)?)b\b/i.exec(model) ?? /(\d+(?:\.\d+)?)b\b/i.exec(model);
  const b = m ? Number(m[1]) : 3;
  if (b >= 30) return "large";
  if (b >= 10) return "medium";
  return "small";
}

export function priceFor(kind: "chat" | "image" | "video", model: string, seconds?: number): number {
  if (kind === "chat") return pricing.chat[chatTier(model)];
  if (kind === "image") return pricing.image;
  const p = pricing.video[seconds ?? 5];
  if (p === undefined) throw new Error("unsupported video length");
  return p;
}
