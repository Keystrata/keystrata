import pino, { type Logger } from "pino";

/**
 * Every path that can carry user content or secrets is redacted. Prompts must never reach logs.
 * A test (log.test.ts) asserts this.
 */
export const REDACT_PATHS = [
  "messages",
  "*.messages",
  "prompt",
  "*.prompt",
  "text",
  "*.text",
  "content",
  "*.content",
  "b64",
  "*.b64",
  "req.headers.authorization",
  "req.headers.cookie",
  "req.headers[\"x-session\"]",
  "headers.authorization",
  "headers.cookie",
  "signature",
  "*.signature",
];

export function createLogger(level = "info", destination?: pino.DestinationStream): Logger {
  return pino(
    {
      level,
      redact: { paths: REDACT_PATHS, censor: "[redacted]" },
      base: undefined,
    },
    destination,
  );
}
