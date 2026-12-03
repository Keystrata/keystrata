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
      <div className="panel">
        <ol className="steps">
          <li>
            Install <a href="https://ollama.com">Ollama</a> and pull a model:{" "}
            <code>ollama pull llama3.2</code>
          </li>
          <li>
            Start the worker: <code>COORDINATOR_URL=wss://YOUR-API/worker npx wi-worker</code>. It prints a{" "}
            <em>worker key</em> address.
          </li>
          <li>Connect your payout wallet below, sign in, and bind that worker key.</li>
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
            <p>
              earned (accrued): {me.data ? formatUnits(BigInt(me.data.earnedMicroUsdc), 6) : "…"}{" "}
              {stableSymbol}
            </p>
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
