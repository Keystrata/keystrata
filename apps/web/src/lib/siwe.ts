"use client";
import { createSiweMessage } from "viem/siwe";
import { api } from "./api";

/** Sign-In With Ethereum. The JWT is kept in memory only (lost on reload, by design). */
export async function signIn(address: `0x${string}`, chainId: number, signMessage: (m: { message: string }) => Promise<`0x${string}`>) {
  const { nonce } = await api<{ nonce: string }>("/auth/nonce");
  const message = createSiweMessage({
    address,
    chainId,
    domain: window.location.host,
    uri: window.location.origin,
    nonce,
    version: "1",
    statement: "Sign in to manage your workers and payouts.",
    issuedAt: new Date(),
    expirationTime: new Date(Date.now() + 10 * 60_000),
  });
  const signature = await signMessage({ message });
  return api<{ token: string; address: string }>("/auth/verify", { method: "POST", body: JSON.stringify({ message, signature }) });
}
