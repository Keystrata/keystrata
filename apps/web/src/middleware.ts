import { NextResponse, type NextRequest } from "next/server";
import { chainById } from "@wi/config";

/**
 * The landing page (/) is static HTML from public/index.html: it has no inline script and no wallet, so it
 * gets a strict CSP without a nonce (scripts and fonts from this origin only, nothing to connect to).
 */
const LANDING_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "object-src 'none'",
].join("; ");

/** Nonce-based CSP on every app page. Wallet RPC reads go to the configured chain RPC only. */
export function middleware(req: NextRequest) {
  if (req.nextUrl.pathname === "/" || req.nextUrl.pathname === "/index.html") {
    const res = NextResponse.next();
    res.headers.set("Content-Security-Policy", LANDING_CSP);
    return res;
  }
  const nonce = btoa(crypto.randomUUID());
  const dev = process.env.NODE_ENV !== "production";
  const chainId = Number(process.env.NEXT_PUBLIC_CHAIN_ID ?? 31337);
  const rpc = chainById(chainId).rpcUrls.join(" ");
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "media-src 'self' data: blob:",
    `connect-src 'self' ${rpc}${dev ? " ws://localhost:3000 ws://127.0.0.1:3000" : ""}`,
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "object-src 'none'",
  ].join("; ");
  const headers = new Headers(req.headers);
  headers.set("x-nonce", nonce);
  // Next.js reads the nonce from the request CSP header and applies it to its own scripts
  headers.set("Content-Security-Policy", csp);
  const res = NextResponse.next({ request: { headers } });
  res.headers.set("Content-Security-Policy", csp);
  return res;
}

export const config = { matcher: ["/((?!api|_next/static|_next/image|favicon.ico).*)"] };
