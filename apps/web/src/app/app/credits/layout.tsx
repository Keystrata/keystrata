import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Credits",
  description: "Everyone gets 5 free credits a day, refilled at midnight UTC.",
};

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
