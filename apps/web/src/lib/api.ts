"use client";
import type { ClientEvent } from "@wi/protocol";

/** All calls go through the same-origin proxy, which attaches the HttpOnly session cookie. */
const BASE = "/api/c/v1";

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public body: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

export async function api<T>(path: string, init: RequestInit & { jwt?: string } = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body) headers.set("content-type", "application/json");
  if (init.jwt) headers.set("authorization", `Bearer ${init.jwt}`);
  const r = await fetch(`${BASE}${path}`, { ...init, headers });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(r.status, (body as { title?: string }).title ?? `http ${r.status}`, body);
  return body as T;
}

/** POST and consume an SSE stream. Returns an abort function. */
export function stream(path: string, body: unknown, onEvent: (e: ClientEvent) => void): AbortController {
  const ctrl = new AbortController();
  void (async () => {
    try {
      const r = await fetch(`${BASE}${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: ctrl.signal,
      });
      if (!r.ok || !r.body) {
        const b = await r.json().catch(() => ({}));
        onEvent({ event: "error", data: { message: (b as { title?: string }).title ?? `http ${r.status}`, refunded: true } });
        return;
      }
      const reader = r.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i: number;
        while ((i = buf.indexOf("\n\n")) >= 0) {
          const block = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const ev = /^event: (.*)$/m.exec(block)?.[1];
          const data = /^data: (.*)$/m.exec(block)?.[1];
          if (ev && data) onEvent({ event: ev, data: JSON.parse(data) } as ClientEvent);
        }
      }
    } catch (e) {
      if ((e as Error).name !== "AbortError") onEvent({ event: "error", data: { message: (e as Error).message, refunded: true } });
    }
  })();
  return ctrl;
}

export interface Status {
  workersOnline: number;
  models: { chat: string[]; image: string[]; video: string[] };
  queueDepth: number;
  totalJobs: number;
  answer: { firstTokenMs: number; totalMs: number; samples: number } | null;
  chain: { id: number; confirmations: number | null };
  balance: { free: number; paid: number } | null;
}
