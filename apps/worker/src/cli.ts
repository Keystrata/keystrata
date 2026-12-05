#!/usr/bin/env node
import { a1111, anthropic, dailyLimit, mock, nvidia, nvidiaImage, nvidiaVideo, ollama, videoHttp, type Adapter } from "./adapters.js";
import { loadIdentity } from "./identity.js";
import { Worker } from "./worker.js";

const argv = process.argv.slice(2);
const flag = (name: string) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
const MOCK = argv.includes("--mock");

// print (creating it on first run) this worker's key address and exit: the operator lists it in HOSTED_WORKERS
if (argv.includes("--print-address")) {
  console.log(loadIdentity().address);
  process.exit(0);
}

// --mock must never reach a real network by accident
const url = process.env.COORDINATOR_URL ?? (MOCK ? "ws://127.0.0.1:4010/worker" : undefined);
if (!url) {
  console.error("set COORDINATOR_URL (e.g. wss://api.example.com/worker)");
  process.exit(1);
}

const adapters: Adapter[] = MOCK
  ? [mock("chat"), mock("image"), mock("video")]
  : [
      ollama(process.env.OLLAMA_URL),
      // hosted APIs, used by the operator's own worker; each capped per day (HOSTED_DAILY_LIMIT, default 500)
      dailyLimit(nvidia(process.env.NVIDIA_API_KEY), Number(process.env.HOSTED_DAILY_LIMIT ?? 500)),
      dailyLimit(anthropic(process.env.ANTHROPIC_API_KEY), Number(process.env.HOSTED_DAILY_LIMIT ?? 500)),
      // pictures and clips cost the provider far more than a chat answer, so their caps are lower
      dailyLimit(nvidiaImage(process.env.NVIDIA_API_KEY), Number(process.env.HOSTED_IMAGE_DAILY_LIMIT ?? 100)),
      dailyLimit(nvidiaVideo(process.env.NVIDIA_API_KEY), Number(process.env.HOSTED_VIDEO_DAILY_LIMIT ?? 20)),
      a1111(process.env.SD_URL),
      videoHttp(process.env.VIDEO_API_URL ?? "", (process.env.VIDEO_MODELS ?? "").split(",").map((s) => s.trim()).filter(Boolean)),
    ];

const identity = loadIdentity();
const devWallet = flag("dev-wallet") as `0x${string}` | undefined;

console.log("inference worker — your idle machine answers strangers, then forgets.");
console.log(`worker key: ${identity.address} (bind it to your payout wallet in the web app)`);

const worker = new Worker({ url, identity, adapters, name: process.env.WORKER_NAME, devWallet });
const models = await worker.detect();
if (!MOCK && models.chat.length + models.image.length + models.video.length === 0) {
  console.error("no backends found: install Ollama (`ollama pull llama3.2`), start Stable Diffusion WebUI, or set NVIDIA_API_KEY / ANTHROPIC_API_KEY");
  process.exit(1);
}
await worker.start();

for (const sig of ["SIGINT", "SIGTERM"] as const)
  process.on(sig, () => {
    console.log("stopping…");
    worker.stop();
    process.exit(0);
  });
