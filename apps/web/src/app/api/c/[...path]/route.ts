import { cookies } from "next/headers";
import type { NextRequest } from "next/server";

/**
 * Same-origin proxy to the coordinator. The anonymous session secret lives ONLY in an HttpOnly cookie,
 * so page scripts (and any XSS) can never read it. Streaming (SSE) responses are passed through.
 */
const UPSTREAM = process.env.COORDINATOR_URL ?? "http://127.0.0.1:4010";
const COOKIE = "wi_session";
/** Reads that return the same public data to anyone, so they are relayed without a session. */
const PUBLIC = /^v1\/(status|pricing)$/;
const ALLOWED = /^v1\/(status|pricing|credits|chat|generate|jobs\/[0-9a-f-]+\/cancel|deposit\/intent|auth\/nonce|auth\/verify|workers\/enroll|workers\/me|workers\/me\/claim|workers\/me\/history)$/;

/**
 * The client IP for the coordinator's per-IP limits. Takes the LAST X-Forwarded-For hop: the one added
 * by the server or load balancer directly in front of this app. Earlier hops are client-supplied and
 * spoofable. The coordinator only honours this header from addresses in its TRUST_PROXY list.
 */
function clientIp(req: NextRequest): string | undefined {
  const hops = req.headers.get("x-forwarded-for")?.split(",").map((h) => h.trim()).filter(Boolean);
  return hops?.at(-1);
}

/**
 * Returns the session from the cookie, or mints a new one. `fresh` forces a new session: used when the
 * coordinator no longer knows the cookie's session (restart of an in-memory store, expiry, wiped DB).
 */
async function ensureSession(ip: string | undefined, fresh = false): Promise<{ session: string; reused: boolean }> {
  const jar = await cookies();
  const existing = jar.get(COOKIE)?.value;
  if (existing && !fresh) return { session: existing, reused: true };
  const r = await fetch(`${UPSTREAM}/v1/session`, { method: "POST", headers: ip ? { "x-forwarded-for": ip } : {} });
  if (!r.ok) throw new Error("coordinator unavailable");
  const { session } = (await r.json()) as { session: string };
  jar.set(COOKIE, session, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/api/c",
    maxAge: 30 * 24 * 3600,
  });
  return { session, reused: false };
}

/** Before launch the coordinator is not running yet: KEYSTRATA_PRELAUNCH=1 (server env, read at runtime) says so plainly. */
const prelaunch = () =>
  Response.json(
    { title: "launching soon", status: 503, prelaunch: true },
    { status: 503, headers: { "content-type": "application/problem+json", "retry-after": "300" } },
  );
const unavailable = () =>
  Response.json({ title: "coordinator unavailable", status: 503 }, { status: 503, headers: { "content-type": "application/problem+json", "retry-after": "10" } });

async function forward(req: NextRequest, path: string[]) {
  const p = path.join("/");
  if (!ALLOWED.test(p)) return Response.json({ title: "not found", status: 404 }, { status: 404 });
  if (process.env.KEYSTRATA_PRELAUNCH === "1") return prelaunch();
  try {
    return await forwardUpstream(req, p);
  } catch (err) {
    if (req.signal.aborted) throw err;
    return unavailable(); // connection refused or reset: a clean 503 instead of an unhandled 500
  }
}

async function forwardUpstream(req: NextRequest, p: string) {
  const ip = clientIp(req);
  const body = req.method === "GET" ? undefined : await req.text(); // read once: a retry re-sends it
  const call = (session: string | null) => {
    const headers: Record<string, string> = session ? { "x-session": session } : {};
    if (ip) headers["x-forwarded-for"] = ip;
    const ct = req.headers.get("content-type");
    if (ct) headers["content-type"] = ct;
    const auth = req.headers.get("authorization");
    if (auth?.startsWith("Bearer ey")) headers.authorization = auth; // SIWE JWT only
    return fetch(`${UPSTREAM}/${p}${req.nextUrl.search}`, {
      method: req.method,
      headers,
      body,
      signal: req.signal, // closing the tab cancels the upstream job
    });
  };
  // The landing page's live numbers are a public read: it marks the request, and no session is minted or
  // sent, or every landing visit would spend the per-IP session budget. The app's own status call (which
  // is what mints the session and shows the balance) does not send the mark.
  if (req.method === "GET" && PUBLIC.test(p) && req.headers.get("x-public-read") === "1") return relay(await call(null));
  const first = await ensureSession(ip);
  let upstream = await call(first.session);
  // A 401 with a cookie we did not just mint means the coordinator forgot that session.
  // Mint a new one and retry once, so a stale cookie cannot lock the user out until it expires.
  // Only for the coordinator's "unknown session" error: other 401s (bad SIWE signature, expired JWT) must
  // not replace the anonymous session, or the user would lose its credits.
  if (upstream.status === 401 && first.reused) {
    const text = await upstream.text();
    if (!/unknown session/i.test(text)) {
      return new Response(text, { status: 401, headers: { "content-type": upstream.headers.get("content-type") ?? "application/json" } });
    }
    upstream = await call((await ensureSession(ip, true)).session);
  }
  return relay(upstream);
}

function relay(upstream: Response) {
  const out = new Headers();
  for (const h of ["content-type", "x-job-id", "cache-control"]) {
    const v = upstream.headers.get(h);
    if (v) out.set(h, v);
  }
  return new Response(upstream.body, { status: upstream.status, headers: out });
}

type Ctx = { params: Promise<{ path: string[] }> };
export async function GET(req: NextRequest, ctx: Ctx) {
  return forward(req, (await ctx.params).path);
}
export async function POST(req: NextRequest, ctx: Ctx) {
  return forward(req, (await ctx.params).path);
}
export const dynamic = "force-dynamic";
