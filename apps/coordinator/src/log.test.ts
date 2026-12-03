import { describe, expect, it } from "vitest";
import { Writable } from "node:stream";
import { createLogger } from "./log.js";

describe("log redaction", () => {
  it("never writes prompt content or secrets", () => {
    let out = "";
    const sink = new Writable({
      write(chunk, _e, cb) {
        out += chunk.toString();
        cb();
      },
    });
    const log = createLogger("info", sink);
    const SECRET_PROMPT = "my-very-private-question-123";
    log.info({ messages: [{ role: "user", content: SECRET_PROMPT }] }, "a");
    log.info({ job: { prompt: SECRET_PROMPT, text: SECRET_PROMPT } }, "b");
    log.info({ req: { headers: { authorization: "Bearer sk_abc", cookie: "s=1" } } }, "c");
    expect(out).not.toContain(SECRET_PROMPT);
    expect(out).not.toContain("sk_abc");
    expect(out).toContain("[redacted]");
  });
});
