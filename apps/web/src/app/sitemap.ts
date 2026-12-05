import type { MetadataRoute } from "next";

const pages = ["", "/docs", "/app/chat", "/app/code", "/app/image", "/app/video", "/app/credits", "/app/worker"];

export default function sitemap(): MetadataRoute.Sitemap {
  return pages.map((p) => ({ url: `https://keystrata.xyz${p}`, changeFrequency: "weekly", priority: p ? 0.7 : 1 }));
}
