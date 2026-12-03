import { createConfig, http } from "wagmi";
import { defineChain } from "viem";
import { chainById } from "@wi/config";

const c = chainById(Number(process.env.NEXT_PUBLIC_CHAIN_ID ?? 31337));

export const appChain = defineChain({
  id: c.chainId,
  name: c.name,
  nativeCurrency: c.nativeCurrency,
  rpcUrls: { default: { http: c.rpcUrls } },
  blockExplorers: c.explorerUrl ? { default: { name: "Explorer", url: c.explorerUrl } } : undefined,
});

// EIP-6963 multi-wallet discovery is on by default in wagmi v2 (multiInjectedProviderDiscovery)
export const wagmiConfig = createConfig({
  chains: [appChain],
  transports: { [appChain.id]: http() },
  ssr: true,
});

/** Symbol of the deposit stablecoin: USDG on Robinhood Chain mainnet, MockUSDC on anvil. */
export const stableSymbol = c.stablecoin.symbol;

/**
 * The stablecoin address comes from @wi/config when the chain pins one (mainnet), so a typo in the env
 * cannot point deposits at a wrong token. NEXT_PUBLIC_USDC_ADDRESS is only used on anvil (MockUSDC).
 */
function stablecoinAddress(): `0x${string}` {
  const fromEnv = process.env.NEXT_PUBLIC_USDC_ADDRESS as `0x${string}` | undefined;
  const pinned = c.stablecoin.address;
  if (!pinned) return fromEnv as `0x${string}`;
  if (fromEnv && fromEnv.toLowerCase() !== pinned.toLowerCase()) {
    throw new Error(`NEXT_PUBLIC_USDC_ADDRESS ${fromEnv} does not match the ${c.stablecoin.symbol} address ${pinned} for chain ${c.chainId}`);
  }
  return pinned;
}

export const addresses = {
  vault: process.env.NEXT_PUBLIC_VAULT_ADDRESS as `0x${string}`,
  usdc: stablecoinAddress(),
  token: process.env.NEXT_PUBLIC_TOKEN_ADDRESS as `0x${string}`,
  distributor: process.env.NEXT_PUBLIC_DISTRIBUTOR_ADDRESS as `0x${string}`,
};
