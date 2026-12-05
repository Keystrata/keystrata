import { afterEach, describe, expect, it, vi } from "vitest";
import { anthropic, dailyLimit, mock, nvidia, nvidiaImage, nvidiaVideo } from "./adapters.js";

const emit = { token() {}, progress() {}, media() {} };

describe("hosted adapters", () => {
  it("offer no models without a key", async () => {
    expect(await nvidia(undefined).detect()).toEqual([]);
    expect(await anthropic(undefined).detect()).toEqual([]);
    expect(await nvidia("k", ["a/b"]).detect()).toEqual(["a/b"]);
  });
  it("dailyLimit stops after the cap", async () => {
    const a = dailyLimit(mock("chat"), 2);
    const job = { model: "mock-1b", messages: [{ role: "user" as const, content: "hi" }] };
    const sig = new AbortController().signal;
    await a.run(job, emit, sig);
    await a.run(job, emit, sig);
    await expect(a.run(job, emit, sig)).rejects.toThrow(/used up/);
  });
});

describe("nvidia media adapters", () => {
  afterEach(() => vi.unstubAllGlobals());
  const sig = new AbortController().signal;

  it("offer nothing without a key", async () => {
    expect(await nvidiaImage(undefined).detect()).toEqual([]);
    expect(await nvidiaVideo(undefined).detect()).toEqual([]);
  });

  it("image: posts the prompt and emits the JPEG", async () => {
    const fetchMock = vi.fn(async () => Response.json({ artifacts: [{ base64: "SU1H", finishReason: "SUCCESS" }] }));
    vi.stubGlobal("fetch", fetchMock);
    const got: string[] = [];
    await nvidiaImage("k", ["black-forest-labs/flux.1-schnell"]).run(
      { model: "black-forest-labs/flux.1-schnell", prompt: "a key" },
      { ...emit, media: (_k, b64) => got.push(b64) },
      sig,
    );
    expect(got).toEqual(["SU1H"]);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(/\/genai\/black-forest-labs\/flux\.1-schnell$/);
    expect(JSON.parse(init.body as string)).toMatchObject({ prompt: "a key", steps: 4 });
  });

  it("image: a filtered answer is an error, so the job is refunded", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ artifacts: [{ base64: "x", finishReason: "CONTENT_FILTERED" }] })));
    await expect(nvidiaImage("k", ["m/i"]).run({ model: "m/i", prompt: "p" }, emit, sig)).rejects.toThrow(/no image/);
  });

  it("video: asks for seconds x 24 frames and emits the MP4", async () => {
    const fetchMock = vi.fn(async () => Response.json({ b64_video: "TVA0" }));
    vi.stubGlobal("fetch", fetchMock);
    const got: string[] = [];
    await nvidiaVideo("k", ["nvidia/cosmos3-nano"]).run(
      { model: "nvidia/cosmos3-nano", prompt: "a key", seconds: 8 },
      { ...emit, media: (_k, b64) => got.push(b64) },
      sig,
    );
    expect(got).toEqual(["TVA0"]);
    const init = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(JSON.parse(init.body as string)).toMatchObject({ model_mode: "text2video", num_frames: 192, fps: 24 });
  });

  it("does not leak provider error bodies", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("secret detail", { status: 401 })));
    await expect(nvidiaVideo("k", ["m/v"]).run({ model: "m/v", prompt: "p" }, emit, sig)).rejects.toThrow(/^video provider returned 401$/);
  });
});
