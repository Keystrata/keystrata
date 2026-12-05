import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Code",
  description: "Ask for code from Claude or NVIDIA Nemotron. Answers come back in fenced code blocks.",
};

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
