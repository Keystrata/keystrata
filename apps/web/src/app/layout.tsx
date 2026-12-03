import type { Metadata } from "next";
import type { ReactNode } from "react";
import { headers } from "next/headers";
import { Providers } from "./providers";
import "./theme.css";

export const metadata: Metadata = {
  title: "Private inference network",
  description: "Anonymous AI inference served by volunteer GPUs. Nothing you type is stored.",
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // reading request headers opts every page into dynamic rendering, required for the per-request CSP nonce
  await headers();
  return (
    <html lang="en">
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
