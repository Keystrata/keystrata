// k6 load test for the coordinator. Run against a local stack only (see README "Load test").
//   API=http://host.docker.internal:4310 docker run --rm -i -e API grafana/k6 run - < tests/load/k6.js
// Each chat iteration acts as a new anonymous user (new session, its own X-Forwarded-For), so it
// spends one free credit and stays under the per-account limit. The coordinator must trust the
// load generator as a proxy (TRUST_PROXY) for the simulated client IPs to count.
import http from "k6/http";
import { check } from "k6";
import { Counter, Trend } from "k6/metrics";

const API = __ENV.API || "http://127.0.0.1:4010";
const chatTtfb = new Trend("chat_ttfb", true);
const rateLimited = new Counter("rate_limited");
const chatDone = new Counter("chat_done");

export const options = {
  scenarios: {
    reads: {
      executor: "constant-arrival-rate",
      exec: "reads",
      rate: 100,
      timeUnit: "1s",
      duration: "30s",
      preAllocatedVUs: 20,
    },
    chat: {
      executor: "ramping-arrival-rate",
      exec: "chat",
      startRate: 1,
      timeUnit: "1s",
      preAllocatedVUs: 40,
      stages: [
        { target: 8, duration: "15s" },
        { target: 8, duration: "20s" },
        { target: 0, duration: "5s" },
      ],
    },
    // one client hammering session creation from a single IP must be throttled
    abuse: { executor: "shared-iterations", exec: "abuse", vus: 1, iterations: 90, startTime: "5s" },
  },
  thresholds: {
    "http_req_failed{scenario:reads}": ["rate<0.01"],
    "http_req_duration{scenario:reads}": ["p(95)<150"],
    "checks{scenario:chat}": ["rate>0.99"],
    "chat_ttfb": ["p(95)<1500"],
    "http_req_duration{name:chat}": ["p(95)<3000"],
    "rate_limited{scenario:abuse}": ["count>0"],
  },
};

const ip = () => `10.${(__VU >> 8) & 255}.${__VU & 255}.${__ITER % 250}`;

export function reads() {
  // many distinct readers (a pool of 1000 client IPs): one IP alone would hit the 60/min per-IP limit
  const headers = { "x-forwarded-for": `10.200.${Math.floor(Math.random() * 4)}.${Math.floor(Math.random() * 250)}` };
  const r = http.get(`${API}/v1/${__ITER % 2 ? "status" : "pricing"}`, { headers, tags: { name: "read" } });
  check(r, { "read 200": (x) => x.status === 200 });
}

export function chat() {
  const headers = { "x-forwarded-for": ip() };
  const s = http.post(`${API}/v1/session`, null, { headers, tags: { name: "session" } });
  if (!check(s, { "session 200": (x) => x.status === 200 })) return;
  const r = http.post(
    `${API}/v1/chat`,
    JSON.stringify({ model: "mock-1b", messages: [{ role: "user", content: "load test prompt, please answer" }] }),
    { headers: { ...headers, "content-type": "application/json", "x-session": s.json("session") }, tags: { name: "chat" }, timeout: "60s" },
  );
  chatTtfb.add(r.timings.waiting);
  const ok = check(r, {
    "chat 200": (x) => x.status === 200,
    "chat streamed to done": (x) => typeof x.body === "string" && x.body.includes("event: done"),
  });
  if (ok) chatDone.add(1);
}

export function abuse() {
  const r = http.post(`${API}/v1/session`, null, {
    headers: { "x-forwarded-for": "192.0.2.77" },
    tags: { name: "abuse" },
    responseCallback: http.expectedStatuses(200, 429),
  });
  if (r.status === 429) rateLimited.add(1);
}
