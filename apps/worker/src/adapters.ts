import type { ChatMessage } from "@wi/protocol";

export interface Emit {
  token(text: string): void;
  progress(pct: number): void;
  media(kind: "image" | "video", b64: string): void;
}

export interface Adapter {
  kind: "chat" | "image" | "video";
  detect(): Promise<string[]>;
  run(job: { model: string; messages?: ChatMessage[]; prompt?: string; seconds?: number }, emit: Emit, signal: AbortSignal): Promise<void>;
}

/* ------------------------------------------------------------------ Ollama (chat) */
export function ollama(base = "http://localhost:11434"): Adapter {
  return {
    kind: "chat",
    async detect() {
      const r = await fetch(`${base}/api/tags`).catch(() => null);
      if (!r?.ok) return [];
      const d = (await r.json()) as { models?: { name: string }[] };
      return (d.models ?? []).map((m) => m.name);
    },
    async run(job, emit, signal) {
      const r = await fetch(`${base}/api/chat`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model: job.model, messages: job.messages, stream: true }),
        signal,
      });
      if (!r.ok || !r.body) throw new Error(`ollama returned ${r.status}`);
      const reader = r.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let nl: number;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line) continue;
          const chunk = JSON.parse(line) as { message?: { content?: string }; done?: boolean };
          if (chunk.message?.content) emit.token(chunk.message.content);
          if (chunk.done) return;
        }
      }
    },
  };
}

/* ------------------------------------------------------------------ AUTOMATIC1111 (image) */
export function a1111(base = "http://localhost:7860"): Adapter {
  return {
    kind: "image",
    async detect() {
      const r = await fetch(`${base}/sdapi/v1/sd-models`).catch(() => null);
      if (!r?.ok) return [];
      const d = (await r.json()) as { model_name: string }[];
      return Array.isArray(d) ? d.map((m) => m.model_name) : [];
    },
    async run(job, emit, signal) {
      const r = await fetch(`${base}/sdapi/v1/txt2img`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ prompt: job.prompt, steps: 20, width: 512, height: 512, override_settings: { sd_model_checkpoint: job.model } }),
        signal,
      });
      if (!r.ok) throw new Error(`stable diffusion returned ${r.status}`);
      const d = (await r.json()) as { images?: string[] };
      const b64 = d.images?.[0];
      if (!b64) throw new Error("no image returned");
      emit.media("image", b64);
    },
  };
}

/* ------------------------------------------------------------------ generic video HTTP backend */
export function videoHttp(base: string, models: string[]): Adapter {
  return {
    kind: "video",
    async detect() {
      return base ? models : [];
    },
    async run(job, emit, signal) {
      const r = await fetch(`${base}/generate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model: job.model, prompt: job.prompt, seconds: job.seconds }),
        signal,
      });
      if (!r.ok) throw new Error(`video backend returned ${r.status}`);
      const d = (await r.json()) as { b64?: string; video_b64?: string };
      const b64 = d.b64 ?? d.video_b64;
      if (!b64) throw new Error("no video returned");
      emit.media("video", b64);
    },
  };
}

/* ------------------------------------------------------------------ mock (dev/e2e) */
const PNG_1PX = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
export function mock(kind: Adapter["kind"]): Adapter {
  return {
    kind,
    async detect() {
      return [kind === "chat" ? "mock-1b" : kind === "image" ? "mock-diffusion" : "mock-video"];
    },
    async run(job, emit, signal) {
      if (kind === "chat") {
        const last = job.messages?.at(-1)?.content ?? "";
        const reply = `[mock] received ${last.length} chars. This answer is deterministic test output.`;
        for (const w of reply.split(/(?<= )/)) {
          if (signal.aborted) return;
          emit.token(w);
          await new Promise((r) => setTimeout(r, 20));
        }
      } else {
        emit.progress(50);
        await new Promise((r) => setTimeout(r, 200));
        emit.media(kind, PNG_1PX);
      }
    },
  };
}
