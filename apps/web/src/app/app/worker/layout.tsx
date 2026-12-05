import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Run a worker",
  description: "Lend your GPU to Keystrata: build the open source worker and answer prompts for other people.",
};

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
