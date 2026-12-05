import { limits, pricing } from "@wi/config";

export default function Docs() {
  return (
    <main className="docs">
      <div className="docs__top">
        <a href="/" className="docs__brand">
          Keystrata
        </a>
        <a href="/app/chat">Open the chat</a>
      </div>
      <h1>Docs</h1>
      <h2>How it works</h2>
      <p>
        Your browser sends a prompt to the coordinator, which hands it to one idle worker over a WebSocket.
        The worker runs the model locally and streams the answer back. Only bookkeeping is stored (model,
        time, cost, status), never content.
      </p>
      <h2>Pricing</h2>
      <ul>
        <li>1 credit = ${pricing.creditMicroUsd / 1e6}</li>
        <li>
          chat: {pricing.chat.small}–{pricing.chat.large} credits by model size
        </li>
        <li>image: {pricing.image} credits</li>
        <li>
          video:{" "}
          {Object.entries(pricing.video)
            .map(([s, c]) => `${s}s=${c}`)
            .join(", ")}{" "}
          credits
        </li>
        <li>{pricing.freeCreditsPerDay} free credits per day per session</li>
      </ul>
      <h2>Limits</h2>
      <p>
        {limits.requestsPerMinutePerAccount} requests/minute, prompts ≤ {limits.promptMaxChars} chars,
        conversations ≤ {limits.conversationMaxMessages} messages / {limits.conversationMaxChars} chars.
      </p>
      <h2>API</h2>
      <pre className="mono">{`curl -X POST $API/v1/keys
curl -X POST $API/v1/chat -H "authorization: Bearer sk_…" -H "content-type: application/json" \\
  -d '{"model":"llama3.2","stream":false,"messages":[{"role":"user","content":"hi"}]}'`}</pre>
      <p>
        Errors use RFC 9457 problem+json: 402 out of credits, 429 rate limited, 503 no worker for the model,
        504 timeout (refunded).
      </p>
    </main>
  );
}
