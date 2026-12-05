import Anthropic from "@anthropic-ai/sdk";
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

/* ------------------------------------------------------------------ hosted APIs (operator-run worker) */
const list = (v: string | undefined, fallback: string[]) =>
  v === undefined ? fallback : v.split(",").map((s) => s.trim()).filter(Boolean);

/**
 * NVIDIA API catalog (build.nvidia.com): an OpenAI-compatible chat endpoint. Error messages never echo
 * the key or the provider's response body, because they are shown to the person chatting.
 */
export function nvidia(key: string | undefined, models = list(process.env.NVIDIA_MODELS, ["nvidia/nemotron-3.5-lightning-30b-a3b", "nvidia/nemotron-3-ultra-550b-a55b"])): Adapter {
  const base = process.env.NVIDIA_BASE_URL ?? "https://integrate.api.nvidia.com/v1";
  return {
    kind: "chat",
    async detect() {
      return key ? models : [];
    },
    async run(job, emit, signal) {
      const r = await fetch(`${base}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${key}`, accept: "text/event-stream" },
        body: JSON.stringify({ model: job.model, messages: job.messages, stream: true, max_tokens: 4096 }),
        signal,
      });
      if (!r.ok || !r.body) throw new Error(`the model provider returned ${r.status}`);
      const reader = r.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return;
        buf += dec.decode(value, { stream: true });
        let nl: number;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line.startsWith("data:")) continue;
          const data = line.slice(5).trim();
          if (data === "[DONE]") return;
          const chunk = JSON.parse(data) as { choices?: { delta?: { content?: string | null } }[] };
          const text = chunk.choices?.[0]?.delta?.content;
          if (text) emit.token(text);
        }
      }
    },
  };
}

/**
 * Anthropic Claude through the official SDK, streamed. Server-side refusal fallbacks are on ("default"
 * routes a declined request to a suitable model inside the same call). Chat runs at low effort.
 */
export function anthropic(key: string | undefined, models = list(process.env.ANTHROPIC_MODELS, ["claude-opus-5-5"])): Adapter {
  const client = key ? new Anthropic({ apiKey: key }) : null;
  const effort = (process.env.ANTHROPIC_EFFORT ?? "low") as "low" | "medium" | "high";
  return {
    kind: "chat",
    async detect() {
      return client ? models : [];
    },
    async run(job, emit, signal) {
      if (!client) throw new Error("anthropic is not configured");
      const all = job.messages ?? [];
      const system = all.filter((m) => m.role === "system").map((m) => m.content).join("\n\n") || undefined;
      const messages = all
        .filter((m) => m.role !== "system")
        .map((m) => ({ role: m.role as "user" | "assistant", content: m.content }));
      try {
        const stream = client.beta.messages.stream(
          {
            model: job.model,
            max_tokens: 8000,
            betas: ["server-side-fallback-2026-07-01"],
            fallbacks: "default",
            output_config: { effort },
            ...(system ? { system } : {}),
            messages,
          },
          { signal },
        );
        stream.on("text", (t) => emit.token(t));
        const final = await stream.finalMessage();
        if (final.stop_reason === "refusal") throw new Error("the model declined to answer this prompt");
      } catch (e) {
        if (signal.aborted) return;
        if (e instanceof Anthropic.RateLimitError) throw new Error("the model provider is busy, try again shortly");
        if (e instanceof Anthropic.APIError) throw new Error(`the model provider returned ${e.status ?? "an error"}`);
        throw e;
      }
    },
  };
}

/** Caps how many jobs a paid-API adapter runs per UTC day, so free credits cannot run up the operator's bill. */
/**
 * NVIDIA-hosted image models (build.nvidia.com genai endpoints), off until NVIDIA_IMAGE_MODELS lists some.
 * The model id is the path after /genai/,
 * e.g. "black-forest-labs/flux.1-schnell"; the answer is one base64 JPEG in artifacts[0].
 */
export function nvidiaImage(key: string | undefined, models = list(process.env.NVIDIA_IMAGE_MODELS, [])): Adapter {
  const base = process.env.NVIDIA_GENAI_URL ?? "https://ai.api.nvidia.com/v1/genai";
  return {
    kind: "image",
    async detect() {
      return key ? models : [];
    },
    async run(job, emit, signal) {
      if (!models.includes(job.model)) throw new Error("model not served here");
      const schnell = job.model.endsWith("schnell");
      const r = await fetch(`${base}/${job.model}`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${key}`, accept: "application/json" },
        body: JSON.stringify({ prompt: job.prompt, width: 1024, height: 1024, steps: schnell ? 4 : 30, ...(schnell ? {} : { mode: "base" }) }),
        signal,
      });
      if (!r.ok) throw new Error(`image provider returned ${r.status}`);
      const d = (await r.json()) as { artifacts?: { base64?: string; finishReason?: string }[] };
      const a = d.artifacts?.[0];
      if (!a?.base64 || a.finishReason === "CONTENT_FILTERED") throw new Error("no image returned");
      emit.media("image", a.base64);
    },
  };
}

/**
 * NVIDIA Cosmos text-to-video (build.nvidia.com cosmos endpoints), off until NVIDIA_VIDEO_MODELS lists some.
 * 24 fps at 480p 16:9, so a 10 s clip is
 * 240 frames (the 480 tier allows 297) and stays well under the 16 MB WebSocket frame as base64 MP4.
 */
export function nvidiaVideo(key: string | undefined, models = list(process.env.NVIDIA_VIDEO_MODELS, [])): Adapter {
  const base = process.env.NVIDIA_COSMOS_URL ?? "https://ai.api.nvidia.com/v1/cosmos";
  return {
    kind: "video",
    async detect() {
      return key ? models : [];
    },
    async run(job, emit, signal) {
      if (!models.includes(job.model)) throw new Error("model not served here");
      const fps = 24;
      emit.progress(5);
      const r = await fetch(`${base}/${job.model}`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${key}`, accept: "application/json" },
        body: JSON.stringify({
          model_mode: "text2video",
          prompt: job.prompt,
          fps,
          resolution: "480_16_9",
          num_frames: (job.seconds ?? 5) * fps,
        }),
        signal,
      });
      if (!r.ok) throw new Error(`video provider returned ${r.status}`);
      const d = (await r.json()) as { b64_video?: string | null };
      if (!d.b64_video) throw new Error("no video returned");
      emit.progress(100);
      emit.media("video", d.b64_video);
    },
  };
}

export function dailyLimit(a: Adapter, max: number): Adapter {
  let day = "";
  let used = 0;
  return {
    ...a,
    async run(job, emit, signal) {
      const today = new Date().toISOString().slice(0, 10);
      if (today !== day) [day, used] = [today, 0];
      if (used >= max) throw new Error("today's free capacity is used up, try again tomorrow");
      used++;
      return a.run(job, emit, signal);
    },
  };
}
