import type { ReactNode } from "react";
import { AppNav } from "@/components/AppNav";
import { StatusBar } from "@/components/StatusBar";

export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <div className="app">
      <AppNav />
      <main className="app-main">
        <StatusBar />
        {children}
      </main>
    </div>
  );
}
