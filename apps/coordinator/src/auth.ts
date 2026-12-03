import { createHash, randomBytes } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import { keccak256, toHex, verifyMessage, type PublicClient } from "viem";
import { parseSiweMessage, validateSiweMessage } from "viem/siwe";
import type { Store, Account } from "./store/types.js";
import { limits } from "@wi/config";

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
export const randomToken = (prefix: string) => `${prefix}_${randomBytes(32).toString("base64url")}`;
/** On-chain account id: keccak256 of the raw secret. The chain never sees the secret itself. */
export const chainAccountIdFor = (secret: string) => keccak256(toHex(secret));

export async function createSecretAccount(store: Store, kind: "session" | "apikey") {
  const secret = randomToken(kind === "session" ? "ses" : "sk");
  const account = await store.createAccount({
    kind,
    secretHash: sha256(secret),
    chainAccountId: chainAccountIdFor(secret),
    wallet: null,
  });
  return { secret, account };
}

export async function accountFromSecret(store: Store, secret: string | undefined): Promise<Account | null> {
  if (!secret || secret.length > 200) return null;
  return store.accountBySecretHash(sha256(secret));
}

/* ------------------------------------------------------------------ SIWE + JWT */

export class SiweAuth {
  private key: Uint8Array;
  constructor(
    private store: Store,
    secret: string,
    private domain: string,
    private chainId: number,
    /** when provided, EIP-1271 smart-wallet signatures are verified on-chain */
    private publicClient?: PublicClient,
  ) {
    this.key = new TextEncoder().encode(secret);
  }

  async nonce(): Promise<string> {
    const n = randomBytes(16).toString("hex");
    await this.store.putNonce(n, 10 * 60_000);
    return n;
  }

  async verify(message: string, signature: `0x${string}`): Promise<{ token: string; address: `0x${string}` }> {
    const parsed = parseSiweMessage(message);
    if (!parsed.address || !parsed.nonce) throw new AuthError("malformed SIWE message");
    const valid = validateSiweMessage({ message: parsed, domain: this.domain, time: new Date() });
    if (!valid || parsed.chainId !== this.chainId) throw new AuthError("SIWE domain/chain/time mismatch");
    if (!(await this.store.consumeNonce(parsed.nonce))) throw new AuthError("unknown or reused nonce");
    const ok = this.publicClient
      ? await this.publicClient.verifyMessage({ address: parsed.address, message, signature })
      : await verifyMessage({ address: parsed.address, message, signature });
    if (!ok) throw new AuthError("bad signature");
    const token = await new SignJWT({ sub: parsed.address.toLowerCase() })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuedAt()
      .setExpirationTime(`${limits.jwtTtlSec}s`)
      .setAudience("wi-coordinator")
      .sign(this.key);
    return { token, address: parsed.address };
  }

  async walletFromJwt(token: string | undefined): Promise<`0x${string}` | null> {
    if (!token) return null;
    try {
      const { payload } = await jwtVerify(token, this.key, { audience: "wi-coordinator" });
      return typeof payload.sub === "string" ? (payload.sub as `0x${string}`) : null;
    } catch {
      return null;
    }
  }
}

export class AuthError extends Error {}
