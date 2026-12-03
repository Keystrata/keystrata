import Link from "next/link";
import type { ReactNode } from "react";
import { StatusBar } from "@/components/StatusBar";

const NAV = [
  ["/app/chat", "Chat"],
  ["/app/code", "Code"],
  ["/app/image", "Image"],
  ["/app/video", "Video"],
  ["/app/credits", "Credits"],
  ["/app/worker", "Worker"],
] as const;

export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <div className="app">
      <nav className="app-nav" aria-label="App">
        {NAV.map(([href, label]) => (
          <Link key={href} href={href}>
            {label}
          </Link>
        ))}
        <Link href="/docs">Docs</Link>
      </nav>
      <main className="app-main">
        <StatusBar />
        {children}
      </main>
    </div>
  );
}
