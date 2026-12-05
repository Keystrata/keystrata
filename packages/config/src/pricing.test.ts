import { describe, expect, it } from "vitest";
import { chatTier, priceFor, pricing, chainById } from "./index.js";

describe("pricing", () => {
  it("splits sum to 100%", () => expect(pricing.workerBps + pricing.burnBps).toBe(10_000));
  it("tiers by param count", () => {
    expect(chatTier("llama3.2:3b")).toBe("small");
    expect(chatTier("qwen2.5:14b")).toBe("medium");
    expect(chatTier("llama3.1:70b")).toBe("large");
    expect(chatTier("mystery")).toBe("small");
    // mixture of experts: priced by active parameters
    expect(chatTier("nvidia/nemotron-3.5-lightning-30b-a3b")).toBe("small");
    expect(chatTier("nvidia/nemotron-3-ultra-550b-a55b")).toBe("large");
    expect(chatTier("qwen3:30b-a12b")).toBe("medium");
  });
  it("prices", () => {
    expect(priceFor("image", "sd")).toBe(10);
    expect(priceFor("video", "v", 8)).toBe(75);
    expect(() => priceFor("video", "v", 7)).toThrow();
  });
  it("finds chains", () => {
    expect(chainById(4663).name).toBe("Robinhood Chain");
    expect(chainById(4663).stablecoin.symbol).toBe("USDG");
    expect(() => chainById(46630)).toThrow(); // testnet removed
  });
});
