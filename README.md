# web3-inference

A private, decentralized AI inference network. Anonymous users send prompts. A coordinator hands each job to a volunteer worker (Ollama / Stable Diffusion / video backend) and streams the answer back. Users pay with credits bought on-chain in USDC or the protocol token, and the payment split happens on-chain at deposit time (70% workers / 30% buy-back-and-burn). Workers claim USDC through Merkle proofs.

Target chain: **Robinhood Chain** (Arbitrum Orbit L2). Local development runs on **anvil**.

## Layout

```
apps/coordinator   Fastify REST + SSE, worker WebSocket hub, dispatcher, billing, payouts, deposit watcher
apps/worker        worker CLI (npx wi-worker) + Ollama / A1111 / video-http / mock adapters
apps/web           Next.js 15 functional UI (unstyled; restyle via src/app/theme.css)
packages/contracts Foundry: ProtocolToken, CreditVault, PayoutDistributor, WorkerRegistry, ManualPriceOracle
packages/protocol  Zod schemas for REST bodies and the versioned worker WS protocol
packages/config    chains, prices, limits (single source of truth)
infra/             docker-compose + Dockerfiles (untested, see "Pending")
docs/              threat-model.md
scripts/smoke.mjs  end-to-end smoke test against a running stack
```

## Prerequisites

Node 22, pnpm 9, Git, Foundry. Docker is needed only for the pending steps.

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

A real worker uses Ollama instead of `--mock`: `ollama pull llama3.2`, then `COORDINATOR_URL=ws://127.0.0.1:4010/worker pnpm --filter @wi/worker dev`. Without `DEV_AUTO_ENROLL`, bind the printed worker key on `/app/worker` (SIWE).

## Tests

| Suite | Command | Status |
|---|---|---|
| Contracts (unit, fuzz 1000 runs, invariants 128×64) | `cd packages/contracts; forge test` | 29 passing |
| Coordinator (ledger, redaction, schema privacy, Merkle↔Solidity, full HTTP+WS flow, SIWE) | `pnpm --filter @wi/coordinator test` | 20 passing |
| On-chain deposit → credits (spawns anvil + forge deploy) | `$env:RUN_ANVIL='1'; pnpm --filter @wi/coordinator exec vitest run src/deposits.anvil.test.ts` | passing |
| Worker (signed auth, streaming, cancel, key file) | `pnpm --filter @wi/worker test` | 3 passing |
| Config / protocol | `pnpm test` | 10 passing |
| Web | `pnpm --filter @wi/web build` (typecheck + build) | passing; checked manually in a browser (chat streams, CSP and security headers active, session cookie unreadable from JS) |

Contract coverage (`forge coverage`): CreditVault 90% lines, PayoutDistributor 81%, WorkerRegistry 100%, oracle 100%. The 95% target is not met yet for the vault and distributor (branches: pause on distributor, permit for the token, `setConfig` success path).

## Build-order status

| # | Step | Status |
|---|---|---|
| 1 | Monorepo, tooling, CI skeleton | done (CI workflow written, not yet run on GitHub) |
| 2 | Protocol schemas | done |
| 3 | Contracts + tests + anvil deploy | done |
| 4 | Indexer | partial: lightweight `DepositWatcher` (viem polling, confirmations, idempotent). **Ponder indexer pending** |
| 5 | Coordinator core (sessions, keys, SIWE, holds, pricing, limits) | done on `MemoryStore`. OpenAPI generation pending |
| 6 | WS hub, dispatcher, queue, timeouts, refunds | done (in-memory queue, single replica) |
| 7 | Worker CLI | done (npm publish + provenance pending) |
| 8 | Deposit crediting + payout epochs/Merkle | done (root posting to chain is a manual operator step) |
| 9 | Anti-fraud: canaries, redundant sampling | **pending** (reputation + ban + on-chain slash exist) |
| 10 | Web app | done (functional, unstyled) |
| 11 | E2E (Playwright), k6 load, privacy grep test | **pending (needs Docker)** |
| 12 | Testnet deployment | **not done on purpose** (no testnet/mainnet deploys, anvil keys only) |
| 13 | Audit prep | threat model written (`docs/threat-model.md`) |

### Pending until Docker works

Docker Desktop is installed but the engine is not running: WSL2 is not installed yet. To enable it:

```powershell
wsl --install   # run as Administrator, then restart and open Docker Desktop
```

Then: `PgStore` (Postgres adapter for `src/db/schema.ts`) + Testcontainers tests, Redis-backed queue/rate limits for multiple coordinator replicas, `infra/docker-compose.yml` (written, never run), Playwright e2e, k6 load test, and the privacy test that greps the DB dump, Redis and logs for a prompt.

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

- The session secret never touches page JS. The browser talks to `/api/c/*` on the web origin, which keeps the session in an HttpOnly cookie and forwards to the coordinator.
- Only paid credits fund worker earnings. Free daily credits are a subsidy.
- Token deposits burn 30% immediately. The 70% that goes to the treasury must be converted to USDC and sent to the distributor by an operator (USDC deposits fund the distributor directly).
- `ManualPriceOracle` is a keeper-set price with a ±20% per-update guard. Replace it with a TWAP adapter once a liquid pool exists.
- On a user cancel mid-stream the job is charged in full (`cancelCaptureBps`). Cancelling before any output is refunded.
