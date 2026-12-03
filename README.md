# web3-inference

A private, decentralized AI inference network. Anonymous users send prompts. A coordinator hands each job to a volunteer worker (Ollama / Stable Diffusion / video backend) and streams the answer back. Users pay with credits bought on-chain in USDC or the protocol token, and the payment split happens on-chain at deposit time (70% workers / 30% buy-back-and-burn). Workers claim USDC through Merkle proofs.

Target chain: **Robinhood Chain** (Arbitrum Orbit L2). Local development runs on **anvil**.

## Layout

```
apps/coordinator   Fastify REST + SSE, worker WebSocket hub, dispatcher, billing, payouts, deposit watcher
apps/worker        worker CLI (npx wi-worker) + Ollama / A1111 / video-http / mock adapters
apps/web           Next.js 15 functional UI (unstyled; restyle via src/app/theme.css)
apps/indexer       Ponder indexer: deposits, payout roots/claims, worker keys/stake/slashes, token burns
packages/contracts Foundry: ProtocolToken, CreditVault, PayoutDistributor, WorkerRegistry, ManualPriceOracle
packages/protocol  Zod schemas for REST bodies and the versioned worker WS protocol
packages/config    chains, prices, limits (single source of truth)
infra/             docker-compose (Postgres, Redis, anvil, deployer) + Dockerfiles for the apps profile
tests/e2e          Playwright end-to-end suite
tests/load         k6 load test
docs/              threat-model.md
scripts/smoke.mjs  end-to-end smoke test against a running stack
```

## Prerequisites

Node 22, pnpm 9, Git, Foundry, Docker (for Postgres/Redis/anvil, Testcontainers tests, k6).

```powershell
pnpm install
cd packages/contracts; pnpm deps; cd ../..   # forge-std + OpenZeppelin (lib/ is not committed)
pnpm turbo run build --filter=@wi/config --filter=@wi/protocol
```

## Run it locally (no Docker)

```powershell
# 1) chain + contracts
anvil
cd packages/contracts; forge script script/Deploy.s.sol --rpc-url http://127.0.0.1:8545 --broadcast

# 2) coordinator (dev auto-enroll lets mock workers join without SIWE)
$env:DEV_AUTO_ENROLL='1'; $env:DEPLOYMENTS_FILE="$PWD\packages\contracts\deployments\31337.json"; pnpm --filter @wi/coordinator dev

# 3) a mock worker (anvil account #1 as payout wallet)
$env:WI_WORKER_HOME="$env:TEMP\wi-worker"; pnpm --filter @wi/worker mock -- --dev-wallet 0x70997970C51812dc3A010C7d01b50e0d17dc79C8

# 4) web (copy apps/web/.env.example to .env.local first)
pnpm --filter @wi/web dev     # http://localhost:3000/app/chat

# smoke test
node scripts/smoke.mjs
```

### With Docker (Postgres + Redis + anvil)

```powershell
docker compose -f infra/docker-compose.yml up -d     # postgres:5432, redis:6379 (no persistence), anvil:8545, then deploys contracts
$env:STORE='pg'; $env:DATABASE_URL='postgres://wi:wi-local-only@127.0.0.1:5432/wi'; $env:DEV_AUTO_ENROLL='1'
$env:DEPLOYMENTS_FILE="$PWD\packages\contracts\deployments\31337.json"; pnpm --filter @wi/coordinator dev
pnpm --filter @wi/indexer start -- --schema indexer   # GraphQL on http://localhost:42069/graphql, totals on /stats
```

Redis runs with `--save "" --appendonly no`: nothing it holds survives a restart. The coordinator does not use it yet (queue and rate limits are in memory on one replica); it is there for the multi-replica step. `docker compose --profile apps up` also builds and starts the coordinator and a mock worker in containers (Dockerfiles not yet exercised end to end).

Coordinator options added in this stage: `CANARY_INTERVAL_MS` (canary probes, 0 = off) and `TRUST_PROXY` (which peers may set `X-Forwarded-For`; default `loopback`, list your load balancer / web server addresses in production; `true` is refused in production).

A real worker uses Ollama instead of `--mock`: `ollama pull llama3.2`, then `COORDINATOR_URL=ws://127.0.0.1:4010/worker pnpm --filter @wi/worker dev`. Without `DEV_AUTO_ENROLL`, bind the printed worker key on `/app/worker` (SIWE).

## Tests

| Suite | Command | Status |
|---|---|---|
| Contracts (unit, fuzz 1000 runs, invariants 128×64) | `cd packages/contracts; forge test` | 29 passing |
| Coordinator (ledger, redaction, Merkle↔Solidity, full HTTP+WS flow, SIWE, canaries, proxy trust) | `pnpm --filter @wi/coordinator test` | 46 passing (Docker needed; `SKIP_DOCKER=1` skips the Testcontainers suites) |
| Store contract on real Postgres (Testcontainers): ledger, concurrent holds, idempotent deposits, DB-level CHECKs | part of the above (`src/store/pg.int.test.ts`) | 12 passing |
| Privacy: markers through chat/system/image/error/cancel/invalid input, then scan every DB row, every trace-level log line and the Postgres log | part of the above (`src/privacy.int.test.ts`) | 3 passing; verified to fail on a planted log leak |
| On-chain deposit → credits (spawns anvil + forge deploy) | `$env:RUN_ANVIL='1'; pnpm --filter @wi/coordinator exec vitest run src/deposits.anvil.test.ts` | passing |
| Worker (signed auth, streaming, cancel, key file) | `pnpm --filter @wi/worker test` | 3 passing |
| Config / protocol | `pnpm test` | 10 passing |
| Web | `pnpm --filter @wi/web build` (typecheck + build) | passing |
| E2E (Playwright; starts coordinator, web and a mock worker on ports 4210/3210) | `pnpm --filter @wi/e2e e2e:install` once, then `pnpm e2e` | 5 passing: CSP + headers, streamed chat spends a free credit, HttpOnly session cookie, nothing kept in browser storage, proxy allow-list |
| Indexer | run against compose anvil + Postgres, then deposit | verified manually: a USDC deposit and a token deposit indexed, `/stats` counts the 30% burn |
| Load (k6 in Docker) | see "Load test" | all thresholds pass locally |

Contract coverage (`forge coverage`): CreditVault 90% lines, PayoutDistributor 81%, WorkerRegistry 100%, oracle 100%. The 95% target is not met yet for the vault and distributor (branches: pause on distributor, permit for the token, `setConfig` success path).

## Build-order status

| # | Step | Status |
|---|---|---|
| 1 | Monorepo, tooling, CI skeleton | done (CI workflow written, not yet run on GitHub) |
| 2 | Protocol schemas | done |
| 3 | Contracts + tests + anvil deploy | done |
| 4 | Indexer | done: Ponder indexer (`apps/indexer`) for analytics/GraphQL; the coordinator still credits from its own `DepositWatcher` (idempotent) |
| 5 | Coordinator core (sessions, keys, SIWE, holds, pricing, limits) | done on `MemoryStore` and `PgStore`. OpenAPI generation pending |
| 6 | WS hub, dispatcher, queue, timeouts, refunds | done (in-memory queue, single replica) |
| 7 | Worker CLI | done (npm publish + provenance pending) |
| 8 | Deposit crediting + payout epochs/Merkle | done (root posting to chain is a manual operator step) |
| 9 | Anti-fraud: canaries, redundant sampling | canaries done (known-answer probes, reputation, quarantine after 3 failures). Redundant sampling pending |
| 10 | Web app | done (functional, unstyled) |
| 11 | E2E (Playwright), k6 load, privacy test | done |
| 12 | Testnet deployment | **not done on purpose** (no testnet/mainnet deploys, anvil keys only) |
| 13 | Audit prep | threat model written (`docs/threat-model.md`) |

### Still open

- Redis-backed queue and rate limits for more than one coordinator replica (Redis runs in compose, unused so far).
- Redundant sampling (send a share of real jobs to two workers and compare).
- The coordinator's own `DepositWatcher` and the Ponder indexer both read deposits; switching crediting to the indexer table is optional.
- CI has not run on GitHub yet; the Dockerfiles for the `apps` compose profile are untested.

## Load test

Runs k6 from its Docker image against a local coordinator. The coordinator must trust the Docker network as a proxy so each simulated user gets its own client IP:

```powershell
$env:PORT='4310'; $env:HOST='0.0.0.0'; $env:STORE='pg'; $env:DATABASE_URL='postgres://wi:wi-local-only@127.0.0.1:5432/wi'
$env:DEV_AUTO_ENROLL='1'; $env:TRUST_PROXY='loopback,172.16.0.0/12,192.168.0.0/16'; pnpm --filter @wi/coordinator dev
# start a few mock workers against ws://127.0.0.1:4310/worker (each with its own WI_WORKER_HOME), then:
Get-Content tests/load/k6.js | docker run --rm -i -e API=http://host.docker.internal:4310 grafana/k6 run -
```

Local result (Postgres, 4 mock workers): 247 chats at up to 8 new users/s, all streamed to `done`, p95 354 ms; reads at 100 rps p95 2 ms with 0 errors; one IP hammering session creation got 37 × 429. Afterwards: 0 open credit holds, 0 negative balances. These numbers measure the coordinator only; mock workers answer in about 300 ms.

## Unverified chain values

`docs.robinhood.com` could not be read from this machine (the TLS connection was intercepted by the ISP and returned a certificate for a different host). The values in `packages/config/src/chains.ts` come from a third-party page ([Bitquery](https://docs.bitquery.io/docs/blockchain/robinhood/robinhood-chain-rpc-chain-id/)) and are marked `verified: false`:

| | Testnet | Mainnet |
|---|---|---|
| chainId | 46630 | 4663 |
| RPC | https://rpc.testnet.chain.robinhood.com | https://rpc.mainnet.chain.robinhood.com |
| Explorer | https://explorer.testnet.chain.robinhood.com | https://robinhoodchain.blockscout.com (another source says robinscan.io) |
| Gas | ETH | ETH |
| USDC | **unknown, placeholder `null`** | **unknown, placeholder `null`** |

Check them against the official docs from another network before any testnet use, then set `verified: true`.

## Design notes and known gaps

- Per-IP limits key on the client IP. The coordinator only believes `X-Forwarded-For` from `TRUST_PROXY` peers, and the web proxy forwards the nearest hop. (Before this stage it trusted the header from anyone, which let any client dodge the per-IP limits.)
- The session secret never touches page JS. The browser talks to `/api/c/*` on the web origin, which keeps the session in an HttpOnly cookie and forwards to the coordinator.
- Only paid credits fund worker earnings. Free daily credits are a subsidy.
- Token deposits burn 30% immediately. The 70% that goes to the treasury must be converted to USDC and sent to the distributor by an operator (USDC deposits fund the distributor directly).
- `ManualPriceOracle` is a keeper-set price with a ±20% per-update guard. Replace it with a TWAP adapter once a liquid pool exists.
- On a user cancel mid-stream the job is charged in full (`cancelCaptureBps`). Cancelling before any output is refunded.
