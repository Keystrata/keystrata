import type { Metadata } from "next";
import type { ReactNode } from "react";
import { headers } from "next/headers";
import { Providers } from "./providers";
import "./theme.css";

export const metadata: Metadata = {
  metadataBase: new URL("https://keystrata.xyz"),
  title: { default: "Keystrata: anonymous AI chat on volunteer GPUs", template: "%s · Keystrata" },
  description:
    "Anonymous AI chat, code, images and video served by volunteer GPUs. Nothing you type is stored.",
  icons: { icon: "/favicon.png" },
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
