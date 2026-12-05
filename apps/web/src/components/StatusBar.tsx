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
