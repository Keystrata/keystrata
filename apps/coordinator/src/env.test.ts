import { describe, expect, it } from "vitest";
import { loadEnv } from "./env.js";

const prod = {
  NODE_ENV: "production",
  JWT_SECRET: "x".repeat(40),
  STORE: "pg",
  DATABASE_URL: "postgres://u:p@127.0.0.1/db",
  CHAIN_ID: "4663",
  RPC_URL: "https://rpc.mainnet.chain.robinhood.com",
  TRUST_PROXY: "127.0.0.1",
};

describe("loadEnv", () => {
  it("production still needs the deployments file unless FREE_ONLY is set", () => {
    expect(() => loadEnv(prod)).toThrow(/DEPLOYMENTS_FILE/);
    expect(loadEnv({ ...prod, FREE_ONLY: "1" }).FREE_ONLY).toBe(true);
  });
  it("parses hosted worker addresses lower-cased", () => {
    const env = loadEnv({ NODE_ENV: "test", HOSTED_WORKERS: " 0xAbC , ,0xDEF" });
    expect(env.HOSTED_WORKERS).toEqual(["0xabc", "0xdef"]);
  });
});
