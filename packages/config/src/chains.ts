/**
 * Chain configuration. Two chains only: local anvil for development and Robinhood Chain mainnet.
 * Mainnet values were checked against docs.robinhood.com (chain, contracts and protocol-contracts pages)
 * and the Blockscout token API.
 */
export type Address = `0x${string}`;

export interface Stablecoin {
  /** Token address. null on anvil: a MockUSDC is deployed and read from deployments/31337.json. */
  address: Address | null;
  symbol: string;
  /** Must be 6: the vault treats one base unit as one micro-USD. */
  decimals: 6;
}

export interface ChainConfig {
  key: "anvil" | "robinhoodMainnet";
  chainId: number;
  name: string;
  nativeCurrency: { name: string; symbol: string; decimals: number };
  rpcUrls: string[];
  explorerUrl: string | null;
  /** Number of confirmations before a deposit is credited. */
  confirmations: number;
  /** The USD stablecoin users deposit. */
  stablecoin: Stablecoin;
  /** True only after the values were checked against docs.robinhood.com. */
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
    stablecoin: { address: null, symbol: "USDC", decimals: 6 },
    verified: true,
  },
  robinhoodMainnet: {
    key: "robinhoodMainnet",
    // docs.robinhood.com/chain (network details) and /chain/contracts (token list).
    chainId: 4663,
    name: "Robinhood Chain",
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpcUrls: ["https://rpc.mainnet.chain.robinhood.com"],
    explorerUrl: "https://robinhoodchain.blockscout.com",
    confirmations: 12,
    // Global Dollar (USDG), the only stablecoin on the official token list; Robinhood lists no native USDC.
    // ERC-20, 6 decimals, EIP-2612 permit. Upgradeable proxy; the issuer can pause it and freeze addresses.
    stablecoin: { address: "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168", symbol: "USDG", decimals: 6 },
    verified: true,
  },
};

export const MAINNET_CHAIN_ID = chains.robinhoodMainnet.chainId;

export function chainById(chainId: number): ChainConfig {
  const c = Object.values(chains).find((x) => x.chainId === chainId);
  if (!c) throw new Error(`unknown chainId ${chainId}`);
  return c;
}
