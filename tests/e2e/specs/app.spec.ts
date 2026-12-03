import { expect, test } from "@playwright/test";

test("pages carry a nonce CSP and hardened headers", async ({ request }) => {
  const res = await request.get("/app/chat");
  expect(res.status()).toBe(200);
  const h = res.headers();
  expect(h["content-security-policy"]).toMatch(/script-src[^;]*'nonce-[A-Za-z0-9+/=]+'/);
  expect(h["x-frame-options"]).toBe("DENY");
  expect(h["x-content-type-options"]).toBe("nosniff");
  expect(h["referrer-policy"]).toBe("no-referrer");
  expect(h["x-powered-by"]).toBeUndefined();
});

test("chat streams an answer from a worker and spends one free credit", async ({ page }) => {
  await page.goto("/app/chat");
  await expect(page.getByRole("combobox")).toHaveValue("mock-1b");
  await expect(page.getByText(/credits: 5 free/)).toBeVisible();

  const prompt = `e2e prompt ${Date.now()}`;
  await page.locator("#prompt").fill(prompt);
  await page.getByRole("button", { name: "send" }).click();

  await expect(page.locator(".msg--user")).toHaveText(prompt);
  await expect(page.locator(".msg--assistant")).toContainText(`received ${prompt.length} chars`);
  await expect(page.getByRole("button", { name: "send" })).toBeEnabled();
  await expect(page.getByText(/credits: 4 free/)).toBeVisible();
});

test("the session lives in an HttpOnly cookie that page scripts cannot read", async ({ page, context }) => {
  await page.goto("/app/chat");
  await expect(page.getByText(/credits: \d+ free/)).toBeVisible();
  const cookie = (await context.cookies()).find((c) => c.name === "wi_session");
  expect(cookie, "session cookie set").toBeDefined();
  expect(cookie!.httpOnly).toBe(true);
  expect(cookie!.sameSite).toBe("Strict");
  expect(await page.evaluate(() => document.cookie)).not.toContain("wi_session");
});

test("conversations are not kept in the browser and wipe clears the screen", async ({ page }) => {
  await page.goto("/app/chat");
  await expect(page.getByRole("combobox")).toHaveValue("mock-1b");
  const prompt = `secret-${Math.random().toString(36).slice(2)}`;
  await page.locator("#prompt").fill(prompt);
  await page.getByRole("button", { name: "send" }).click();
  await expect(page.locator(".msg--assistant")).toContainText("received");

  const stored = await page.evaluate(async () => {
    const dump = (s: Storage) => Object.keys(s).map((k) => `${k}=${s.getItem(k)}`).join("\n");
    const idb = "databases" in indexedDB ? (await indexedDB.databases()).map((d) => d.name).join(",") : "";
    return [dump(localStorage), dump(sessionStorage), idb].join("\n");
  });
  expect(stored).not.toContain(prompt);

  await page.getByRole("button", { name: "wipe conversation" }).click();
  await expect(page.getByText(prompt)).toHaveCount(0);

  await page.locator("#prompt").fill(prompt);
  await page.reload();
  await expect(page.getByRole("combobox")).toHaveValue("mock-1b");
  await expect(page.getByText(prompt)).toHaveCount(0);
});

test("the coordinator is only reachable through the allow-listed proxy", async ({ request }) => {
  expect((await request.get("/api/c/v1/status")).status()).toBe(200);
  expect((await request.get("/api/c/healthz")).status()).toBe(404);
  expect((await request.get("/api/c/v1/keys")).status()).toBe(404);
  expect((await request.get("/api/c/v1/../healthz")).status()).toBe(404);
});
