import type { Metadata } from "next";
import { chainById, limits, pricing } from "@wi/config";

export const metadata: Metadata = {
  title: "Docs",
  description: "How Keystrata works, what you are trusting, prices, limits and contract addresses.",
};

const chain = chainById(Number(process.env.NEXT_PUBLIC_CHAIN_ID ?? 4663));
/** an address, linked to the block explorer when the chain has one */
const Addr = ({ a }: { a: string }) =>
  chain.explorerUrl ? <a className="mono" href={`${chain.explorerUrl}/address/${a}`}>{a}</a> : <code>{a}</code>;
const ours = [
  ["Vault (deposits and the 70/30 split)", process.env.NEXT_PUBLIC_VAULT_ADDRESS],
  ["Payout distributor (hourly Merkle claims)", process.env.NEXT_PUBLIC_DISTRIBUTOR_ADDRESS],
  ["Keystrata token", process.env.NEXT_PUBLIC_TOKEN_ADDRESS],
] as const;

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
      <h2 id="trust">What you are trusting</h2>
      <p>
        &ldquo;Nothing saved&rdquo; is a promise about how Keystrata is run, not something the design makes
        impossible. Be clear on who can read a prompt while it is answered:
      </p>
      <ul>
        <li>
          <strong>The coordinator</strong> sees your prompt in plain text while it routes it. It keeps it in
          memory for the length of the answer and writes only model, time, cost and status to its database. You
          are trusting the operator to run it that way.
        </li>
        <li>
          <strong>The worker</strong> that answers sees the prompt too, because it runs the model. Workers are
          anonymous volunteers; they never learn who you are, but they could log what they are sent.
        </li>
        <li>
          <strong>The model provider</strong>, for models Keystrata runs itself: names starting with{" "}
          <code>claude-</code> go to Anthropic and names like <code>meta/…</code> or <code>nvidia/…</code> go to
          NVIDIA. They receive the prompt without anything that identifies you, under their own API terms
          and data policies. Volunteer models run on the volunteer&rsquo;s own machine instead.
        </li>
        <li>
          <strong>Nobody else</strong>: every hop (browser to coordinator, coordinator to worker) runs over TLS, sessions are anonymous cookies, and
          no account, email or wallet is needed to chat.
        </li>
      </ul>
      <p>So do not send secrets, passwords or personal data you would not show a stranger.</p>
      <h2 id="contracts">Contracts on {chain.name}</h2>
      <p>
        Keystrata&rsquo;s own contracts are deployed at launch. Until then this list says &ldquo;not deployed
        yet&rdquo;; any other address claiming to be Keystrata is not ours.
      </p>
      <ul>
        {ours.map(([label, addr]) => (
          <li key={label}>
            {label}:{" "}
            {addr ? (
              <Addr a={addr} />
            ) : (
              <em>not deployed yet</em>
            )}
          </li>
        ))}
        <li>
          Payment token, not ours: {chain.stablecoin.symbol}{" "}
          {chain.stablecoin.address ? <Addr a={chain.stablecoin.address} /> : "(a local mock token)"}, the stablecoin credits are bought with.
        </li>
      </ul>
      <h2>Pricing</h2>
      <ul>
        <li>1 credit = ${pricing.creditMicroUsd / 1e6}</li>
        <li>
          chat: {pricing.chat.small}–{pricing.chat.large} credits by model size
        </li>
        <li>image: {pricing.image} credits (coming soon)</li>
        <li>
          video:{" "}
          {Object.entries(pricing.video)
            .map(([s, c]) => `${s}s=${c}`)
            .join(", ")}{" "}
          credits (coming soon)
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
