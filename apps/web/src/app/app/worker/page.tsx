"use client";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAccount, useSignMessage, useWriteContract } from "wagmi";
import { formatUnits } from "viem";
import { api, ApiError } from "@/lib/api";
import { signIn } from "@/lib/siwe";
import { addresses, appChain, stableSymbol } from "@/lib/wagmi";
import { distributorAbi } from "@/lib/abi";
import { Wallet } from "@/components/Wallet";

interface Me {
  wallet: string;
  workers: { workerAddress: string; name: string; online: boolean; reputation: number; banned: boolean }[];
  earnedMicroUsdc: string;
}
interface Claim {
  claim: { epoch: number; root: string; cumulative: string; proof: `0x${string}`[] } | null;
}
interface Day {
  day: string;
  jobs: number;
  earnedMicroUsdc: string;
}
interface History {
  earnedMicroUsdc: string;
  /** null when the chain could not be read */
  withdrawnMicroUsdc: string | null;
  balanceMicroUsdc: string | null;
  today: Day;
  daily: Day[];
  jobs: { id: string; kind: string; model: string; finishedAt: number; earnedMicroUsdc: string }[];
  withdrawals: { txHash: string; epoch: number; amountMicroUsdc: string; at: number }[] | null;
}

const BUILD = `git clone https://github.com/Keystrata/keystrata
cd keystrata
pnpm install --filter "@wi/worker..."
pnpm --filter "@wi/worker..." build`;
const START = `# macOS, Linux
COORDINATOR_URL=wss://keystrata.xyz/worker node apps/worker/dist/cli.js

# Windows PowerShell
$env:COORDINATOR_URL="wss://keystrata.xyz/worker"; node apps/worker/dist/cli.js`;

const usd = (micro: string) => Number(formatUnits(BigInt(micro), 6)).toFixed(micro === "0" ? 2 : 4);
const when = (ms: number) =>
  new Date(ms).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

function DailyChart({ days }: { days: Day[] }) {
  // bars show earnings; while nothing was paid yet (free-credit jobs only) they show jobs served instead
  const paid = days.some((d) => d.earnedMicroUsdc !== "0");
  const value = (d: Day) => (paid ? Number(d.earnedMicroUsdc) : d.jobs);
  const max = Math.max(1, ...days.map(value));
  return (
    <ol className="bars" aria-label={`${paid ? "Earnings" : "Jobs served"} per day, last 14 days`}>
      {days.map((d) => (
        <li key={d.day} title={`${d.day}: ${usd(d.earnedMicroUsdc)} · ${d.jobs} jobs`}>
          <span className="bars__bar" style={{ height: `${(value(d) / max) * 100}%` }} />
          <span className="bars__day">{d.day.slice(8)}</span>
        </li>
      ))}
    </ol>
  );
}

export default function WorkerPage() {
  const { address } = useAccount();
  const { signMessageAsync } = useSignMessage();
  const { writeContract, data: claimTx, error: claimErr } = useWriteContract();
  const [jwt, setJwt] = useState<string | null>(null);
  const [workerAddress, setWorkerAddress] = useState("");
  const [msg, setMsg] = useState("");

  const me = useQuery({
    queryKey: ["me", jwt],
    queryFn: () => api<Me>("/workers/me", { jwt: jwt! }),
    enabled: !!jwt,
    refetchInterval: 15_000,
  });
  const claim = useQuery({
    queryKey: ["claim", jwt],
    queryFn: () => api<Claim>("/workers/me/claim", { jwt: jwt! }),
    enabled: !!jwt,
  });
  const history = useQuery({
    queryKey: ["history", jwt],
    queryFn: () => api<History>("/workers/me/history", { jwt: jwt! }),
    enabled: !!jwt,
    refetchInterval: 15_000,
  });
  const h = history.data;

  async function doSignIn() {
    if (!address) return;
    try {
      const r = await signIn(address, appChain.id, (m) => signMessageAsync(m));
      setJwt(r.token);
      setMsg("");
    } catch (e) {
      setMsg((e as Error).message);
    }
  }

  async function enroll(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api("/workers/enroll", {
        method: "POST",
        jwt: jwt!,
        body: JSON.stringify({ workerAddress: workerAddress.trim(), name: "worker" }),
      });
      setMsg("worker key bound to your wallet");
      void me.refetch();
    } catch (err) {
      setMsg(err instanceof ApiError ? err.message : "enroll failed");
    }
  }

  return (
    <section className="stack" aria-label="Worker">
      <div className="page-head">
        <h1>Run a worker</h1>
        <p>
          Your GPU answers prompts for other people. You earn {stableSymbol} from 70% of paid credits,
          claimable every hour.
        </p>
      </div>
      {!addresses.distributor && (
        <p className="notice" role="note">
          Payouts start once Keystrata’s contracts are live on Robinhood Chain. Until then everyone uses free
          credits, so a worker serves prompts without earning; every job it serves is still counted.
        </p>
      )}
      <div className="panel">
        <ol className="steps">
          <li>
            Install <a href="https://ollama.com">Ollama</a>, <a href="https://nodejs.org">Node.js 20+</a> and{" "}
            <a href="https://pnpm.io/installation">pnpm</a>, then pull a model: <code>ollama pull llama3.2</code>
          </li>
          <li>
            Build the worker from the{" "}
            <a href="https://github.com/Keystrata/keystrata">open source code</a>:
            <pre className="cmd">
              <code>{BUILD}</code>
            </pre>
          </li>
          <li>
            Print your <em>worker key</em>: <code>node apps/worker/dist/cli.js --print-address</code>
          </li>
          <li>Connect your payout wallet below, sign in, and bind that worker key.</li>
          <li>
            Start the worker and leave it running:
            <pre className="cmd">
              <code>{START}</code>
            </pre>
          </li>
        </ol>
        <Wallet />
        {address && !jwt && (
          <button type="button" onClick={doSignIn}>
            sign in with ethereum
          </button>
        )}
        {jwt && (
          <>
            <form onSubmit={enroll} className="row">
              <label>
                worker key{" "}
                <input
                  className="mono"
                  value={workerAddress}
                  onChange={(e) => setWorkerAddress(e.target.value)}
                  placeholder="0x…"
                />
              </label>
              <button type="submit">bind</button>
            </form>
            <h3>Your machines</h3>
            <ul className="machines">
              {me.data?.workers.map((w) => (
                <li key={w.workerAddress} className="mono">
                  {w.workerAddress} · {w.online ? "online" : "offline"} · rep {w.reputation.toFixed(2)}{" "}
                  {w.banned && "· banned"}
                </li>
              ))}
            </ul>
            <h3>Earnings ({stableSymbol})</h3>
            <dl className="facts">
              <div>
                <dt>Balance to claim</dt>
                <dd>{h ? (h.balanceMicroUsdc !== null ? usd(h.balanceMicroUsdc) : "–") : "…"}</dd>
              </div>
              <div>
                <dt>Today ({h?.today.jobs ?? 0} jobs)</dt>
                <dd>{h ? usd(h.today.earnedMicroUsdc) : "…"}</dd>
              </div>
              <div>
                <dt>Earned in total</dt>
                <dd>{h ? usd(h.earnedMicroUsdc) : me.data ? usd(me.data.earnedMicroUsdc) : "…"}</dd>
              </div>
              <div>
                <dt>Withdrawn</dt>
                <dd>{h ? (h.withdrawnMicroUsdc !== null ? usd(h.withdrawnMicroUsdc) : "–") : "…"}</dd>
              </div>
            </dl>
            {h && <DailyChart days={h.daily} />}
            <h3>Recent jobs</h3>
            {h && h.jobs.length === 0 && <p className="muted">No jobs served yet. Keep the worker online.</p>}
            {h && h.jobs.length > 0 && (
              <ul className="ledger">
                {h.jobs.map((j) => (
                  <li key={j.id}>
                    <span className="muted">{when(j.finishedAt)}</span>
                    <span>
                      {j.kind} · {j.model}
                    </span>
                    <span>{j.earnedMicroUsdc === "0" ? <span className="muted">free credits</span> : `+${usd(j.earnedMicroUsdc)}`}</span>
                  </li>
                ))}
              </ul>
            )}
            <h3>Withdrawals</h3>
            {h && h.withdrawals === null && <p className="muted">Withdrawals could not be read from the chain right now.</p>}
            {h && h.withdrawals?.length === 0 && <p className="muted">No withdrawals yet.</p>}
            {h && h.withdrawals && h.withdrawals.length > 0 && (
              <ul className="ledger">
                {h.withdrawals.map((w) => (
                  <li key={w.txHash}>
                    <span className="muted">{when(w.at)}</span>
                    <span className="mono">
                      epoch {w.epoch} · {w.txHash.slice(0, 10)}…{w.txHash.slice(-6)}
                    </span>
                    <span>{usd(w.amountMicroUsdc)}</span>
                  </li>
                ))}
              </ul>
            )}
            {claim.data?.claim ? (
              <button
                type="button"
                onClick={() =>
                  writeContract({
                    address: addresses.distributor,
                    abi: distributorAbi,
                    functionName: "claim",
                    args: [
                      BigInt(claim.data!.claim!.epoch),
                      address!,
                      BigInt(claim.data!.claim!.cumulative),
                      claim.data!.claim!.proof,
                    ],
                  })
                }
              >
                claim {formatUnits(BigInt(claim.data.claim.cumulative), 6)} {stableSymbol} (epoch{" "}
                {claim.data.claim.epoch})
              </button>
            ) : (
              <p className="muted">
                no claimable epoch yet, roots are published hourly after a challenge window
              </p>
            )}
            {claimTx && <p className="mono">claim tx {claimTx}</p>}
            {claimErr && <p className="msg--error">{claimErr.message.split("\n")[0]}</p>}
          </>
        )}
        {msg && <p role="alert">{msg}</p>}
      </div>
    </section>
  );
}
