"use client";
import { useAccount, useConnect, useDisconnect, useSwitchChain } from "wagmi";
import { appChain } from "@/lib/wagmi";

/** Lists every EIP-6963 wallet the browser announces. */
export function Wallet() {
  const { address, chainId, isConnected } = useAccount();
  const { connectors, connect, error, isPending } = useConnect();
  const { disconnect } = useDisconnect();
  const { switchChain } = useSwitchChain();

  if (!isConnected)
    return (
      <div className="row">
        {connectors.length === 0 && <span className="muted">no wallet found, install an EVM wallet</span>}
        {connectors.map((c) => (
          <button
            key={c.uid}
            type="button"
            disabled={isPending}
            onClick={() => connect({ connector: c, chainId: appChain.id })}
          >
            connect {c.name}
          </button>
        ))}
        {error && <span className="msg--error">{error.message.split("\n")[0]}</span>}
      </div>
    );

  return (
    <div className="row">
      <span className="mono">{address}</span>
      {chainId !== appChain.id && (
        <button type="button" onClick={() => switchChain({ chainId: appChain.id })}>
          switch to {appChain.name}
        </button>
      )}
      <button type="button" onClick={() => disconnect()}>
        disconnect
      </button>
    </div>
  );
}
