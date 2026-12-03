/**
 * Chain configuration. Addresses that could not be verified from an official source are `null`
 * and must be filled in before use (see README → "Unverified chain values").
 */
export type Address = `0x${string}`;

export interface ChainConfig {
  key: "anvil" | "robinhoodTestnet" | "robinhoodMainnet";
  chainId: number;
  name: string;
  nativeCurrency: { name: string; symbol: string; decimals: number };
  rpcUrls: string[];
  explorerUrl: string | null;
  /** Number of confirmations before a deposit is credited. */
  confirmations: number;
  /** USDC address. null = not verified yet. On anvil a MockUSDC is deployed. */
  usdc: Address | null;
  /** Set to true only after values were checked against docs.robinhood.com. */
  verified: boolean;
}

export const chains: Record<ChainConfig["key"], ChainConfig> = {
  anvil: {
    key: "anvil",
    chainId: 31337,
    name: "Anvil (local)",
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpcUrls: ["http://127.0.0.1:8545"],
    explorerUrl: null,
    confirmations: 1,
    usdc: null, // MockUSDC address is read from deployments/31337.json
    verified: true,
  },
  robinhoodTestnet: {
    key: "robinhoodTestnet",
    // Source: docs.bitquery.io (citing Robinhood docs). docs.robinhood.com could not be reached (TLS interception).
    chainId: 46630,
    name: "Robinhood Chain Testnet",
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpcUrls: ["https://rpc.testnet.chain.robinhood.com"],
    explorerUrl: "https://explorer.testnet.chain.robinhood.com",
    confirmations: 3,
    usdc: null, // TODO: official testnet USDC address not found
    verified: false,
  },
  robinhoodMainnet: {
    key: "robinhoodMainnet",
    // Source: docs.bitquery.io. Explorer differs between sources (blockscout vs robinscan) — verify.
    chainId: 4663,
    name: "Robinhood Chain",
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpcUrls: ["https://rpc.mainnet.chain.robinhood.com"],
    explorerUrl: "https://robinhoodchain.blockscout.com",
    confirmations: 12,
    usdc: null, // TODO: official mainnet USDC address not found
    verified: false,
  },
};

export function chainById(chainId: number): ChainConfig {
  const c = Object.values(chains).find((x) => x.chainId === chainId);
  if (!c) throw new Error(`unknown chainId ${chainId}`);
  return c;
}
