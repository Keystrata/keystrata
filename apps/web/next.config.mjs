import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  // self-contained server bundle (server.js + traced node_modules) for the VPS; trace from the monorepo root
  output: "standalone",
  outputFileTracingRoot: resolve(dirname(fileURLToPath(import.meta.url)), "../.."),
  // e2e and local tools load the dev server via 127.0.0.1 rather than localhost
  allowedDevOrigins: ["127.0.0.1"],
  reactStrictMode: true,
  transpilePackages: ["@wi/config", "@wi/protocol"],
  // the landing page is the static public/index.html (its design kit changes the DOM, so React does not hydrate it)
  async rewrites() {
    return {
      beforeFiles: [
        { source: "/", destination: "/index.html" },
        // browsers ask for /favicon.ico on their own; serve the PNG mark
        { source: "/favicon.ico", destination: "/favicon.png" },
      ],
    };
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
          { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
        ],
      },
    ];
  },
};
export default nextConfig;
