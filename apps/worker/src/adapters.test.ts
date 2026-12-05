import { describe, expect, it } from "vitest";
import { anthropic, dailyLimit, mock, nvidia } from "./adapters.js";

const emit = { token() {}, progress() {}, media() {} };

describe("hosted adapters", () => {
  it("offer no models without a key", async () => {
    expect(await nvidia(undefined).detect()).toEqual([]);
    expect(await anthropic(undefined).detect()).toEqual([]);
    expect(await nvidia("k", ["a/b"]).detect()).toEqual(["a/b"]);
  });
  it("dailyLimit stops after the cap", async () => {
    const a = dailyLimit(mock("chat"), 2);
    const job = { model: "mock-1b", messages: [{ role: "user" as const, content: "hi" }] };
    const sig = new AbortController().signal;
    await a.run(job, emit, sig);
    await a.run(job, emit, sig);
    await expect(a.run(job, emit, sig)).rejects.toThrow(/used up/);
  });
});
