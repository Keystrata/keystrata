"use client";
import { useState, type ReactNode } from "react";

/**
 * A small Markdown renderer for model answers: fenced code, inline code, bold, italic, headings, lists,
 * quotes and http(s) links. It builds React elements only (never HTML strings), so a worker's answer
 * can not inject markup or script. It is safe on partial text while an answer streams: an unclosed
 * fence renders as a code block that keeps growing.
 */
export function Markdown({ text }: { text: string }) {
  return <div className="md">{blocks(text)}</div>;
}

const FENCE = /^\s*(```|~~~)\s*([\w+#.-]*)\s*$/;
const HEADING = /^(#{1,6})\s+(.*)$/;
const UL = /^\s*[-*+]\s+(.*)$/;
const OL = /^\s*(\d+)[.)]\s+(.*)$/;
const QUOTE = /^\s*>\s?(.*)$/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;

function blocks(src: string): ReactNode[] {
  const lines = src.replace(/\r\n?/g, "\n").split("\n");
  const out: ReactNode[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    const key = out.length;
    const fence = FENCE.exec(line);
    if (fence) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !new RegExp(`^\\s*${fence[1]}\\s*$`).test(lines[i]!)) body.push(lines[i++]!);
      i++; // closing fence (or past the end while streaming)
      out.push(<CodeBlock key={key} lang={fence[2] ?? ""} code={body.join("\n")} />);
      continue;
    }
    if (!line.trim()) {
      i++;
      continue;
    }
    const h = HEADING.exec(line);
    if (h) {
      const Tag = `h${Math.min(h[1]!.length + 2, 6)}` as "h3" | "h4" | "h5" | "h6";
      out.push(<Tag key={key}>{inline(h[2]!)}</Tag>);
      i++;
      continue;
    }
    if (RULE.test(line)) {
      out.push(<hr key={key} />);
      i++;
      continue;
    }
    if (UL.test(line) || OL.test(line)) {
      const ordered = !UL.test(line);
      const re = ordered ? OL : UL;
      const items: string[] = [];
      while (i < lines.length) {
        const m = re.exec(lines[i]!);
        if (m) items.push(ordered ? m[2]! : m[1]!);
        else if (lines[i]!.trim() && /^\s{2,}/.test(lines[i]!) && items.length) items[items.length - 1] += " " + lines[i]!.trim();
        else break;
        i++;
      }
      const start = ordered ? Number(OL.exec(line)![1]) : undefined;
      const lis = items.map((t, n) => <li key={n}>{inline(t)}</li>);
      out.push(ordered ? <ol key={key} start={start}>{lis}</ol> : <ul key={key}>{lis}</ul>);
      continue;
    }
    if (QUOTE.test(line)) {
      const q: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i]!)) q.push(QUOTE.exec(lines[i++]!)![1]!);
      out.push(<blockquote key={key}>{blocks(q.join("\n"))}</blockquote>);
      continue;
    }
    // paragraph: runs until a blank line or the start of another block
    const para: string[] = [];
    while (
      i < lines.length &&
      lines[i]!.trim() &&
      !FENCE.test(lines[i]!) &&
      !HEADING.test(lines[i]!) &&
      !UL.test(lines[i]!) &&
      !OL.test(lines[i]!) &&
      !QUOTE.test(lines[i]!)
    )
      para.push(lines[i++]!);
    out.push(
      <p key={key}>
        {para.map((l, n) => (
          <span key={n}>
            {n > 0 && <br />}
            {inline(l)}
          </span>
        ))}
      </p>,
    );
  }
  return out;
}

// `code` | **bold** | __bold__ | [text](http…) | *italic* | _italic_
const INLINE = /(`+)([^`]+?)\1|\*\*(.+?)\*\*|__(.+?)__|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|\*(?!\s)([^*]+?)\*|\b_(?!\s)([^_]+?)_\b/g;

function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index! > last) out.push(text.slice(last, m.index));
    const k = out.length;
    if (m[2] !== undefined) out.push(<code key={k}>{m[2]}</code>);
    else if (m[3] !== undefined || m[4] !== undefined) out.push(<strong key={k}>{inline((m[3] ?? m[4])!)}</strong>);
    else if (m[5] !== undefined)
      out.push(
        <a key={k} href={m[6]} target="_blank" rel="noopener noreferrer nofollow">
          {inline(m[5])}
        </a>,
      );
    else out.push(<em key={k}>{inline((m[7] ?? m[8])!)}</em>);
    last = m.index! + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="md__code">
      <div className="md__codebar">
        <span>{lang || "code"}</span>
        <button
          type="button"
          onClick={() => {
            void navigator.clipboard?.writeText(code).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            });
          }}
        >
          {copied ? "copied" : "copy"}
        </button>
      </div>
      <pre>
        <code>{code}</code>
      </pre>
    </div>
  );
}
