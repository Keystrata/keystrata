// Smoke test against a running coordinator + mock worker.
//   terminal 1: DEV_AUTO_ENROLL=1 pnpm --filter @wi/coordinator dev
//   terminal 2: pnpm --filter @wi/worker mock -- --dev-wallet 0x70997970C51812dc3A010C7d01b50e0d17dc79C8
//   terminal 3: node scripts/smoke.mjs
const BASE = process.env.API ?? "http://127.0.0.1:4010";

const { session } = await (await fetch(`${BASE}/v1/session`, { method: "POST" })).json();
const status = await (await fetch(`${BASE}/v1/status`)).json();
console.log("status:", JSON.stringify(status));
const model = status.models.chat[0];
if (!model) throw new Error("no worker online");

const res = await fetch(`${BASE}/v1/chat`, {
  method: "POST",
  headers: { "content-type": "application/json", "x-session": session },
  body: JSON.stringify({ model, messages: [{ role: "user", content: "hello from the smoke test" }] }),
});
console.log("chat:", res.status, res.headers.get("content-type"));
const reader = res.body.getReader();
const dec = new TextDecoder();
let raw = "";
for (;;) {
  const { done, value } = await reader.read();
  if (done) break;
  raw += dec.decode(value);
}
const text = [...raw.matchAll(/event: token\ndata: (.*)/g)].map((m) => JSON.parse(m[1]).text).join("");
console.log("answer:", text);
console.log("final event:", raw.trim().split("\n\n").at(-1));

if (status.models.image[0]) {
  const img = await (
    await fetch(`${BASE}/v1/generate`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-session": session },
      body: JSON.stringify({ kind: "image", model: status.models.image[0], prompt: "a lighthouse", stream: false }),
    })
  ).json();
  // expected with only free credits: 402 (an image costs 10 credits, a session gets 5 free per day)
  if (img.status) console.log("image:", img.status, img.title, "price", img.priceCredits);
  else console.log("image:", img.model, `${img.image_b64?.length ?? 0} b64 chars`, "cost", img.costCredits);
}
console.log("credits:", JSON.stringify(await (await fetch(`${BASE}/v1/credits`, { headers: { "x-session": session } })).json()));
