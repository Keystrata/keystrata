import { readFileSync } from "node:fs";
import { createConfig } from "ponder";
import { CreditVaultAbi, ERC20TransferAbi, PayoutDistributorAbi, WorkerRegistryAbi } from "./abis";

const file = process.env.DEPLOYMENTS_FILE ?? "../../packages/contracts/deployments/31337.json";
const d = JSON.parse(readFileSync(file, "utf8")) as {
  chainId: number;
  startBlock: number;
  vault: `0x${string}`;
  distributor: `0x${string}`;
  registry: `0x${string}`;
  token: `0x${string}`;
};

const chain = {
  id: d.chainId,
  rpc: process.env.RPC_URL ?? "http://127.0.0.1:8545",
  pollingInterval: Number(process.env.POLLING_INTERVAL_MS ?? 1_000),
};

export default createConfig({
  database: { kind: "postgres", connectionString: process.env.DATABASE_URL ?? "postgres://wi:wi-local-only@127.0.0.1:5432/wi" },
  chains: { app: chain },
  contracts: {
    CreditVault: { chain: "app", abi: CreditVaultAbi, address: d.vault, startBlock: d.startBlock },
    PayoutDistributor: { chain: "app", abi: PayoutDistributorAbi, address: d.distributor, startBlock: d.startBlock },
    WorkerRegistry: { chain: "app", abi: WorkerRegistryAbi, address: d.registry, startBlock: d.startBlock },
    ProtocolToken: { chain: "app", abi: ERC20TransferAbi, address: d.token, startBlock: d.startBlock },
  },
});
