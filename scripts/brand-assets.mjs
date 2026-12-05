// Renders the brand rasters from apps/web/public/logo.svg with the e2e suite's Chromium:
//   favicon.png (64), logo.png (512, the mark on the ink tile, for apple-touch and avatars)
// and share.jpg (1200x630, the live hero) when a web server is given:
//   node scripts/brand-assets.mjs [http://127.0.0.1:3000]
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const pub = resolve(root, "apps/web/public");
const { chromium } = createRequire(resolve(root, "tests/e2e/package.json"))("@playwright/test");
const svg = readFileSync(resolve(pub, "logo.svg"), "utf8");

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });

async function render(file, size, html) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<!doctype html><style>html,body{margin:0;background:transparent}</style>${html}`);
  await page.screenshot({ path: resolve(pub, file), omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
}
await render("favicon.png", 64, svg.replace("<svg ", '<svg width="64" height="64" '));
await render(
  "logo.png",
  512,
  `<div style="width:512px;height:512px;border-radius:112px;background:radial-gradient(circle at 30% 20%,#2a2440,#141414 70%);display:grid;place-items:center">${svg.replace("<svg ", '<svg width="330" height="330" ')}</div>`,
);

const site = process.argv[2];
if (site) {
  await page.setViewportSize({ width: 1200, height: 630 });
  await page.goto(site, { waitUntil: "networkidle" });
  await page.waitForTimeout(3500); // entrance reveals and the key settle
  // the share card shows the brand, not a live status line or the scroll hint
  await page.addStyleTag({ content: ".hero__live,.hero__scroll{visibility:hidden!important}" });
  await page.screenshot({ path: resolve(pub, "share.jpg"), type: "jpeg", quality: 86 });
}
await browser.close();
console.log("brand assets written to apps/web/public");
