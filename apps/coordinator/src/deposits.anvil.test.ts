/**
 * Integration test against a real local chain: spawns anvil, deploys the contracts with forge, deposits
 * USDC into CreditVault and checks that the watcher credits the session. Needs `anvil` + `forge` on PATH.
 * Skipped unless RUN_ANVIL=1.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createWalletClient, http, parseAbi, publicActions } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { foundry } from "viem/chains";
import { MemoryStore } from "./store/memory.js";
import { createSecretAccount } from "./auth.js";
import { DepositWatcher } from "./deposits.js";
import { createLogger } from "./log.js";

const RUN = process.env.RUN_ANVIL === "1";
const PORT = 8547;
const RPC = `http://127.0.0.1:${PORT}`;
const contractsDir = resolve(__dirname, "../../../packages/contracts");

describe.skipIf(!RUN)("deposit watcher on anvil", () => {
  let anvil: ChildProcess;
  let d: { vault: `0x${string}`; usdc: `0x${string}`; startBlock: number };

  beforeAll(async () => {
    anvil = spawn("anvil", ["--port", String(PORT), "--silent"], { stdio: "ignore" });
    await new Promise((r) => setTimeout(r, 2500));
    execFileSync("forge", ["script", "script/Deploy.s.sol", "--rpc-url", RPC, "--broadcast", "--silent"], {
      cwd: contractsDir,
      stdio: "ignore",
      shell: process.platform === "win32",
    });
    d = JSON.parse(readFileSync(resolve(contractsDir, "deployments/31337.json"), "utf8"));
  }, 120_000);

  afterAll(() => {
    anvil?.kill();
  });

  it("credits a USDC deposit exactly once", async () => {
    const store = new MemoryStore();
    const { account } = await createSecretAccount(store, "session");
    // anvil account #1 received 1M mock USDC in Deploy.s.sol
    const user = privateKeyToAccount("0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d");
    const wallet = createWalletClient({ account: user, chain: { ...foundry, rpcUrls: { default: { http: [RPC] } } }, transport: http(RPC) }).extend(publicActions);
    const erc20 = parseAbi(["function approve(address,uint256) returns (bool)"]);
    const vaultAbi = parseAbi(["function depositUsdc(bytes32 accountId, uint256 amount)"]);
    await wallet.waitForTransactionReceipt({ hash: await wallet.writeContract({ address: d.usdc, abi: erc20, functionName: "approve", args: [d.vault, 10_000_000n] }) });
    await wallet.waitForTransactionReceipt({ hash: await wallet.writeContract({ address: d.vault, abi: vaultAbi, functionName: "depositUsdc", args: [account.chainAccountId, 10_000_000n] }) });

    const watcher = new DepositWatcher({ rpcUrl: RPC, vault: d.vault, startBlock: BigInt(d.startBlock), confirmations: 1 }, store, createLogger("silent"));
    expect(await watcher.tick()).toBe(1);
    expect(await watcher.tick()).toBe(0);
    const bal = await store.balance(account.id, new Date().toISOString().slice(0, 10));
    expect(bal.paid).toBe(100); // $10 / $0.10
  }, 60_000);
});
