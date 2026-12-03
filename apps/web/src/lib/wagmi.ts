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

export const addresses = {
  vault: process.env.NEXT_PUBLIC_VAULT_ADDRESS as `0x${string}`,
  usdc: process.env.NEXT_PUBLIC_USDC_ADDRESS as `0x${string}`,
  token: process.env.NEXT_PUBLIC_TOKEN_ADDRESS as `0x${string}`,
  distributor: process.env.NEXT_PUBLIC_DISTRIBUTOR_ADDRESS as `0x${string}`,
};
