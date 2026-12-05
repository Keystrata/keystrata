import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Video",
  description: "Make a 5 to 10 second clip with an open model on a volunteer GPU.",
};

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
