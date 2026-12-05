import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Image",
  description: "Make a picture with an open model on a volunteer GPU. Failed jobs are refunded.",
};

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
