import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Chat",
  description: "Ask Claude or NVIDIA Nemotron anything. No account, and the conversation is never saved.",
};

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
