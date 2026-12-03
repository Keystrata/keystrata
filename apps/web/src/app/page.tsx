import Link from "next/link";

export default function Home() {
  return (
    <main className="app-main">
      <h1>Private inference network</h1>
      <p>Ask a question; a volunteer machine answers it and forgets. No account, no logs of what you type.</p>
      <p className="row">
        <Link href="/app/chat">Open the app</Link>
        <Link href="/app/worker">Run a worker</Link>
        <Link href="/docs">Docs</Link>
      </p>
    </main>
  );
}
