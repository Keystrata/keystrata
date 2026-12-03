import { describe, expect, it } from "vitest";
import { ChatRequest, GenerateRequest, ServerMessage, WorkerMessage } from "./index.js";

const id = "6f1c1a52-5d3b-4a43-9c55-0f6b5b1f6e21";

describe("rest schemas", () => {
  it("accepts a chat request and defaults stream", () => {
    const r = ChatRequest.parse({ model: "llama3.2", messages: [{ role: "user", content: "hi" }] });
    expect(r.stream).toBe(true);
  });
  it("rejects long prompts", () => {
    const r = ChatRequest.safeParse({ model: "m", messages: [{ role: "user", content: "x".repeat(2001) }] });
    expect(r.success).toBe(false);
  });
  it("rejects too-long conversations", () => {
    const messages = Array.from({ length: 13 }, () => ({ role: "user" as const, content: "x".repeat(1999) }));
    expect(ChatRequest.safeParse({ model: "m", messages }).success).toBe(false);
  });
  it("validates video seconds", () => {
    expect(GenerateRequest.safeParse({ kind: "video", model: "v", prompt: "p", seconds: 7 }).success).toBe(false);
    expect(GenerateRequest.safeParse({ kind: "video", model: "v", prompt: "p", seconds: 8 }).success).toBe(true);
  });
});

describe("ws schemas", () => {
  it("parses job and token messages", () => {
    expect(
      ServerMessage.parse({ type: "job", jobId: id, kind: "chat", model: "m", messages: [], deadline: 1 }).type,
    ).toBe("job");
    expect(WorkerMessage.parse({ type: "token", jobId: id, text: "a" }).type).toBe("token");
  });
  it("rejects unknown message types", () => {
    expect(WorkerMessage.safeParse({ type: "exec", cmd: "rm -rf" }).success).toBe(false);
  });
});
