"use client";
import { useQuery } from "@tanstack/react-query";
import { api, type Status } from "@/lib/api";

export function useStatus() {
  return useQuery({ queryKey: ["status"], queryFn: () => api<Status>("/status"), refetchInterval: 10_000 });
}

export function StatusBar() {
  const { data, isError } = useStatus();
  return (
    <div className={`statusbar${isError ? " statusbar--down" : ""}`} role="status" aria-live="polite">
      {isError ? (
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
