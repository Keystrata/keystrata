import Link from "next/link";

/** Shown in place of a feature that is not live yet (no worker serves it, or the contracts are not deployed). */
export function ComingSoon({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="stack" aria-label={title}>
      <div className="page-head">
        <h1>
          {title} <span className="soon">Coming soon</span>
        </h1>
        <p>{children}</p>
      </div>
      <div className="soon-card">
        <p>Chat and Code are live now, with 5 free credits a day.</p>
        <Link className="soon-card__cta" href="/app/chat">
          Open the chat
        </Link>
      </div>
    </section>
  );
}
