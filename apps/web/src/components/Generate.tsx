"use client";
import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { limits, pricing } from "@wi/config";
import { stream } from "@/lib/api";
import { ComingSoon } from "./ComingSoon";
import { useStatus, useUnavailable } from "./StatusBar";

interface Result {
  prompt: string;
  b64?: string;
  error?: string;
  pct?: number;
}

export function Generate({ kind }: { kind: "image" | "video" }) {
  const { data: status } = useStatus();
  const qc = useQueryClient();
  const unavailable = useUnavailable(kind);
  const models = status?.models[kind] ?? [];
  const [model, setModel] = useState("");
  const [seconds, setSeconds] = useState<5 | 8 | 10>(5);
  const [prompt, setPrompt] = useState("");
  const [results, setResults] = useState<Result[]>([]);
  const [busy, setBusy] = useState(false);
  const cost = kind === "image" ? pricing.image : pricing.video[seconds];
  // once status has loaded and no worker serves this kind, the feature is not open yet
  const soon = !!status && models.length === 0;

  useEffect(() => {
    if (!models.includes(model)) setModel(models[0] ?? "");
  }, [models, model]);

  const patch = (p: Partial<Result>) =>
    setResults((r) => {
      const c = [...r];
      c[c.length - 1] = { ...c[c.length - 1]!, ...p };
      return c;
    });

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const text = prompt.trim();
    if (!text || !model || busy) return;
    setResults((r) => [...r, { prompt: text }]);
    setBusy(true);
    stream(
      "/generate",
      kind === "image" ? { kind, model, prompt: text } : { kind, model, prompt: text, seconds },
      (ev) => {
        if (ev.event === "progress") patch({ pct: ev.data.pct });
        if (ev.event === "image" || ev.event === "video") patch({ b64: ev.data.b64 });
        if (ev.event === "error")
          patch({ error: `${ev.data.message}${ev.data.refunded ? " (credits returned)" : ""}` });
        if (ev.event === "done" || ev.event === "error") {
          setBusy(false);
          void qc.invalidateQueries({ queryKey: ["status"] });
        }
      },
    );
  }

  if (soon)
    return (
      <ComingSoon title={kind === "image" ? "Image" : "Video"}>
        {kind === "image"
          ? "Pictures from open models open once credits can be bought on Robinhood Chain."
          : "Short clips from open models open once credits can be bought on Robinhood Chain."}
      </ComingSoon>
    );

  return (
    <section className="stack" aria-label={kind}>
      <div className="page-head">
        <h1>{kind === "image" ? "Image" : "Video"}</h1>
        <p>
          {kind === "image"
            ? "One picture from an open model on a volunteer GPU."
            : "A clip of 5 to 10 seconds from an open model."}{" "}
          Failed jobs are refunded.
        </p>
      </div>
      <form onSubmit={submit} className="panel">
        <div className="row">
          <label>
            model{" "}
            <select value={model} onChange={(e) => setModel(e.target.value)}>
              {models.length === 0 && <option value="">no models online</option>}
              {models.map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </label>
          {kind === "video" && (
            <label>
              length{" "}
              <select value={seconds} onChange={(e) => setSeconds(Number(e.target.value) as 5 | 8 | 10)}>
                {[5, 8, 10].map((s) => (
                  <option key={s} value={s}>
                    {s}s
                  </option>
                ))}
              </select>
            </label>
          )}
          <span className="cost">{cost} credits</span>
        </div>
        <textarea
          aria-label="prompt"
          placeholder={kind === "image" ? "Describe the picture" : "Describe the clip"}
          value={prompt}
          maxLength={limits.promptMaxChars}
          onChange={(e) => setPrompt(e.target.value)}
        />
        <div className="row">
          <button type="submit" disabled={busy || !model} aria-describedby={unavailable ? `${kind}-why` : undefined}>
            generate
          </button>
          {unavailable && (
            <p id={`${kind}-why`} className="notice">
              {unavailable}
            </p>
          )}
        </div>
      </form>
      <div className="gen__results">
        {results.map((r, i) => (
          <figure key={i}>
            {r.b64 ? (
              kind === "image" ? (
                <img src={`data:image/png;base64,${r.b64}`} alt={r.prompt} />
              ) : (
                <video src={`data:video/mp4;base64,${r.b64}`} controls />
              )
            ) : (
              <p className={r.error ? "msg--error" : "muted"}>
                {r.error ?? `working… ${r.pct ? `${r.pct}%` : ""}`}
              </p>
            )}
            <figcaption className="muted">{r.prompt}</figcaption>
          </figure>
        ))}
      </div>
    </section>
  );
}
