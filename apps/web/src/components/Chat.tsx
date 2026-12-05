"use client";
import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { limits } from "@wi/config";
import type { ChatMessage } from "@wi/protocol";
import { Markdown } from "./Markdown";
import { stream } from "@/lib/api";
import { useStatus, useUnavailable } from "./StatusBar";

const CODE_SYSTEM =
  "You are a coding assistant. Answer with correct, idiomatic code in fenced blocks tagged with the language. Keep prose short.";

type Msg = ChatMessage & { error?: boolean };

/** Conversation lives in component memory only. Nothing is persisted on this device or the server. */
export function Chat({ mode }: { mode: "chat" | "code" }) {
  const { data: status } = useStatus();
  const qc = useQueryClient();
  const [model, setModel] = useState("");
  const [input, setInput] = useState("");
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [busy, setBusy] = useState(false);
  const ctrl = useRef<AbortController | null>(null);

  const unavailable = useUnavailable("chat");
  const models = status?.models.chat ?? [];
  useEffect(() => {
    if (!models.includes(model)) setModel(models[0] ?? "");
  }, [models, model]);

  function send(e: React.FormEvent) {
    e.preventDefault();
    const text = input.trim();
    if (!text || !model || busy) return;
    const history: Msg[] = [...msgs.filter((m) => !m.error), { role: "user", content: text }];
    setMsgs([...history, { role: "assistant", content: "" }]);
    setInput("");
    setBusy(true);
    const messages = (
      mode === "code" ? [{ role: "system" as const, content: CODE_SYSTEM }, ...history] : history
    ).map(({ role, content }) => ({ role, content }));
    ctrl.current = stream("/chat", { model, messages }, (ev) => {
      if (ev.event === "token")
        setMsgs((m) => {
          const c = [...m];
          c[c.length - 1] = { ...c[c.length - 1]!, content: c[c.length - 1]!.content + ev.data.text };
          return c;
        });
      if (ev.event === "error")
        setMsgs((m) => [
          ...m.slice(0, -1),
          {
            role: "assistant",
            content: `error: ${ev.data.message}${ev.data.refunded ? " (credits returned)" : ""}`,
            error: true,
          },
        ]);
      if (ev.event === "done" || ev.event === "error") {
        setBusy(false);
        void qc.invalidateQueries({ queryKey: ["status"] });
      }
    });
  }

  return (
    <section className="panel chat" aria-label={mode === "code" ? "Code assistant" : "Chat"}>
      <div className="row chat__bar">
        <label>
          model{" "}
          <select value={model} onChange={(e) => setModel(e.target.value)} disabled={models.length === 0}>
            {models.length === 0 && <option value="">no models online</option>}
            {models.map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
        </label>
        <button type="button" onClick={() => setMsgs([])} disabled={busy}>
          wipe conversation
        </button>
      </div>
      <div className="chat__thread" aria-live="polite">
        {msgs.length === 0 && (
          <div className="chat__empty">
            <strong>{mode === "code" ? "Ask for code" : "Ask anything"}</strong>
            <span>
              {mode === "code"
                ? "Answers come back in fenced code blocks."
                : "One volunteer worker answers. Keystrata keeps no copy of the conversation."}
            </span>
            {unavailable && (
              <p id="chat-why" className="notice">
                {unavailable}
              </p>
            )}
          </div>
        )}
        {msgs.map((m, i) => (
          <div key={i} className={`msg msg--${m.role}${m.error ? " msg--error" : ""}`}>
            {m.role === "assistant" && m.content && !m.error ? (
              <Markdown text={m.content} />
            ) : (
              m.content || (busy && i === msgs.length - 1 ? "…" : "")
            )}
          </div>
        ))}
      </div>
      <form className="chat__composer" onSubmit={send}>
        <label htmlFor="prompt" className="muted">
          Your prompt passes through the coordinator to one worker and is not saved. <a href="/docs#trust">What you are trusting</a>
        </label>
        <textarea
          id="prompt"
          value={input}
          placeholder={mode === "code" ? "Describe the code you need" : "Write a prompt"}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }
          }}
          maxLength={limits.promptMaxChars}
          onChange={(e) => setInput(e.target.value)}
        />
        <div className="row">
          <button type="submit" disabled={busy || !model} aria-describedby={unavailable ? "chat-why" : undefined}>
            send
          </button>
          {unavailable && msgs.length > 0 && (
            <span id="chat-why" className="muted">
              {unavailable}
            </span>
          )}
          {busy && (
            <button type="button" onClick={() => ctrl.current?.abort()}>
              stop
            </button>
          )}
          <span className="muted">
            {input.length}/{limits.promptMaxChars}
          </span>
        </div>
      </form>
    </section>
  );
}
