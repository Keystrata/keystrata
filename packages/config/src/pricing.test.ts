import { describe, expect, it } from "vitest";
import { chatTier, priceFor, pricing, chainById } from "./index.js";

describe("pricing", () => {
  it("splits sum to 100%", () => expect(pricing.workerBps + pricing.burnBps).toBe(10_000));
  it("tiers by param count", () => {
    expect(chatTier("llama3.2:3b")).toBe("small");
    expect(chatTier("qwen2.5:14b")).toBe("medium");
    expect(chatTier("llama3.1:70b")).toBe("large");
    expect(chatTier("mystery")).toBe("small");
  });
  it("prices", () => {
    expect(priceFor("image", "sd")).toBe(10);
    expect(priceFor("video", "v", 8)).toBe(75);
    expect(() => priceFor("video", "v", 7)).toThrow();
  });
  it("finds chains", () => expect(chainById(46630).name).toMatch(/Testnet/));
});
