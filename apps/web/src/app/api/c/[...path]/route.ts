import { cookies } from "next/headers";
import type { NextRequest } from "next/server";

/**
 * Same-origin proxy to the coordinator. The anonymous session secret lives ONLY in an HttpOnly cookie,
 * so page scripts (and any XSS) can never read it. Streaming (SSE) responses are passed through.
 */
const UPSTREAM = process.env.COORDINATOR_URL ?? "http://127.0.0.1:4010";
const COOKIE = "wi_session";
const ALLOWED = /^v1\/(status|pricing|credits|chat|generate|jobs\/[0-9a-f-]+\/cancel|deposit\/intent|auth\/nonce|auth\/verify|workers\/enroll|workers\/me|workers\/me\/claim)$/;

/**
 * The client IP for the coordinator's per-IP limits. Takes the LAST X-Forwarded-For hop: the one added
 * by the server or load balancer directly in front of this app. Earlier hops are client-supplied and
 * spoofable. The coordinator only honours this header from addresses in its TRUST_PROXY list.
 */
function clientIp(req: NextRequest): string | undefined {
  const hops = req.headers.get("x-forwarded-for")?.split(",").map((h) => h.trim()).filter(Boolean);
  return hops?.at(-1);
}

async function ensureSession(ip: string | undefined): Promise<string> {
  const jar = await cookies();
  const existing = jar.get(COOKIE)?.value;
  if (existing) return existing;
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
  return session;
}

async function forward(req: NextRequest, path: string[]) {
  const p = path.join("/");
  if (!ALLOWED.test(p)) return Response.json({ title: "not found", status: 404 }, { status: 404 });
  const ip = clientIp(req);
  const session = await ensureSession(ip);
  const headers: Record<string, string> = { "x-session": session };
  if (ip) headers["x-forwarded-for"] = ip;
  const ct = req.headers.get("content-type");
  if (ct) headers["content-type"] = ct;
  const auth = req.headers.get("authorization");
  if (auth?.startsWith("Bearer ey")) headers.authorization = auth; // SIWE JWT only
  const upstream = await fetch(`${UPSTREAM}/${p}${req.nextUrl.search}`, {
    method: req.method,
    headers,
    body: req.method === "GET" ? undefined : await req.text(),
    signal: req.signal, // closing the tab cancels the upstream job
  });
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
