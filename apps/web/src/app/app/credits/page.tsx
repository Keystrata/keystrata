"use client";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAccount, useReadContract, useWriteContract, useWaitForTransactionReceipt } from "wagmi";
import { parseUnits } from "viem";
import { pricing } from "@wi/config";
import { api } from "@/lib/api";
import { addresses, stableSymbol } from "@/lib/wagmi";
import { erc20Abi, vaultAbi } from "@/lib/abi";
import { Wallet } from "@/components/Wallet";

interface Intent {
  chainId: number;
  accountId: `0x${string}`;
}

/** Pay with the chain stablecoin (USDG on mainnet, MockUSDC on anvil): approve, then CreditVault.depositUsdc(accountId, amount). Credits arrive via the deposit watcher. */
export default function CreditsPage() {
  const qc = useQueryClient();
  const { address } = useAccount();
  const [usd, setUsd] = useState("10");
  const intent = useQuery({ queryKey: ["intent"], queryFn: () => api<Intent>("/deposit/intent") });
  const amount = (() => {
    try {
      return parseUnits(usd || "0", 6);
    } catch {
      return 0n;
    }
  })();
  const allowance = useReadContract({
    address: addresses.usdc,
    abi: erc20Abi,
    functionName: "allowance",
    args: address ? [address, addresses.vault] : undefined,
    query: { enabled: !!address },
  });
  const { writeContract, data: hash, isPending, error } = useWriteContract();
  const receipt = useWaitForTransactionReceipt({ hash });
  const needsApprove = (allowance.data ?? 0n) < amount;
  const credits = Number(amount / BigInt(pricing.creditMicroUsd));

  if (receipt.isSuccess) {
    void allowance.refetch();
    void qc.invalidateQueries({ queryKey: ["status"] });
  }

  return (
    <section className="panel" aria-label="Buy credits">
      <h2>Buy credits</h2>
      <p className="muted">
        1 credit = ${pricing.creditMicroUsd / 1e6}. {pricing.workerBps / 100}% of every payment goes to workers, {pricing.burnBps / 100}% to the
        buy-back-and-burn reserve, split on-chain by the vault contract.
      </p>
      <Wallet />
      <p className="mono muted">deposit account id: {intent.data?.accountId ?? "…"}</p>
      <label>
        amount ({stableSymbol}){" "}
        <input inputMode="decimal" value={usd} onChange={(e) => setUsd(e.target.value)} />
      </label>{" "}
      <span>= {credits} credits</span>
      <div className="row">
        {needsApprove ? (
          <button
            type="button"
            disabled={!address || isPending || amount === 0n}
            onClick={() => writeContract({ address: addresses.usdc, abi: erc20Abi, functionName: "approve", args: [addresses.vault, amount] })}
          >
            1. approve {stableSymbol}
          </button>
        ) : (
          <button
            type="button"
            disabled={!address || isPending || !intent.data || amount === 0n}
            onClick={() =>
              writeContract({ address: addresses.vault, abi: vaultAbi, functionName: "depositUsdc", args: [intent.data!.accountId, amount] })
            }
          >
            2. deposit
          </button>
        )}
      </div>
      {hash && <p className="mono">tx {hash} {receipt.isLoading ? "· confirming…" : receipt.isSuccess ? "· confirmed, credits appear shortly" : ""}</p>}
      {error && <p className="msg--error">{error.message.split("\n")[0]}</p>}
    </section>
  );
}
