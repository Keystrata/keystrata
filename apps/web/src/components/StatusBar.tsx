"use client";
import { useQuery } from "@tanstack/react-query";
import { ApiError, api, type Status } from "@/lib/api";

/** True when the web app answers "launching soon" (KEYSTRATA_PRELAUNCH=1 on the server, coordinator not live yet). */
export const isPrelaunch = (err: unknown) => err instanceof ApiError && err.status === 503 && err.body.prelaunch === true;

export function useStatus() {
  return useQuery({
    queryKey: ["status"],
    queryFn: () => api<Status>("/status"),
    refetchInterval: (q) => (isPrelaunch(q.state.error) ? false : 10_000),
    retry: (n, err) => !isPrelaunch(err) && n < 3,
  });
}

/**
 * Why a prompt cannot be sent right now, or null when it can. Shown next to the disabled send button,
 * so a click never silently does nothing.
 */
export function useUnavailable(kind: "chat" | "image" | "video"): string | null {
  const { data, error, isError, isPending } = useStatus();
  if (isPrelaunch(error))
    return "Keystrata has not launched yet. Chat opens once the contracts are live on Robinhood Chain.";
  if (isError) return "The network is unreachable right now. Try again in a minute.";
  if (isPending) return "Checking which models are online…";
  if ((data?.models[kind] ?? []).length === 0)
    return "No volunteer worker is serving this kind of model right now. Try again in a few minutes.";
  return null;
}

export function StatusBar() {
  const { data, isError, error } = useStatus();
  return (
    <div className={`statusbar${isError ? " statusbar--down" : ""}`} role="status" aria-live="polite">
      {isPrelaunch(error) ? (
        <span>launching soon on Robinhood Chain</span>
      ) : isError ? (
        <span>network unreachable</span>
      ) : (
        <>
          <span>{data?.workersOnline ?? "…"} workers online</span>
          <span>queue {data?.queueDepth ?? "…"}</span>
          <span>
            credits: {data?.balance ? `${data.balance.free} free · ${data.balance.paid} paid` : "…"}
          </span>
        </>
      )}
    </div>
  );
}
