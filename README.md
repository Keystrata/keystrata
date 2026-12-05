# Keystrata

A private, decentralized AI inference network. Anonymous users send prompts. A coordinator hands each job to a volunteer worker (Ollama / Stable Diffusion / video backend) and streams the answer back. Users pay with credits bought on-chain in a USD stablecoin (USDG on Robinhood Chain mainnet, MockUSDC on anvil) or the protocol token, and the payment split happens on-chain at deposit time (70% workers / 30% buy-back-and-burn). Workers claim the stablecoin through Merkle proofs.

Target chain: **Robinhood Chain mainnet** (chainId 4663, Arbitrum Orbit L2). Local development runs on **anvil**. There is no testnet config.

## Layout

```
apps/coordinator   Fastify REST + SSE, worker WebSocket hub, dispatcher, billing, payouts, deposit watcher
apps/worker        worker CLI (npx wi-worker) + Ollama / A1111 / video-http / mock adapters
apps/web           Next.js 15 functional UI (unstyled; restyle via src/app/theme.css)
apps/indexer       Ponder indexer: deposits, payout roots/claims, worker keys/stake/slashes, token burns
packages/contracts Foundry: ProtocolToken, CreditVault, PayoutDistributor, WorkerRegistry, ManualPriceOracle
packages/protocol  Zod schemas for REST bodies and the versioned worker WS protocol
packages/config    chains, prices, limits (single source of truth)
infra/mainnet      env templates for the Robinhood Chain deployment
tests/e2e          Playwright end-to-end suite
tests/load         k6 load test
docs/              threat-model.md
scripts/smoke.mjs  end-to-end smoke test against a running stack
```

## Prerequisites

Node 22, pnpm 9, Git, Foundry, PostgreSQL 16 (native install, no Docker). k6 only for the load test.

```powershell
pnpm install
cd packages/contracts; pnpm deps; cd ../..   # forge-std + OpenZeppelin (lib/ is not committed)
pnpm turbo run build --filter=@wi/config --filter=@wi/protocol
```

## Run it locally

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

### With PostgreSQL (durable store)

Without `STORE=pg` the coordinator keeps everything in memory and forgets it on restart. For a durable local store, install PostgreSQL 16 natively (the official Windows binaries from EnterpriseDB), then create the local role and database once:

```powershell
initdb -D D:\postgres\data -U wi -W -E UTF8 --locale=C --auth=scram-sha-256   # password: wi-local-only (local only)
pg_ctl -D D:\postgres\data -l D:\postgres\postgres.log start
createdb -h 127.0.0.1 -U wi wi
```

Then run the coordinator against it (migrations run on start):

```powershell
$env:STORE='pg'; $env:DATABASE_URL='postgres://wi:wi-local-only@127.0.0.1:5432/wi'; $env:DEV_AUTO_ENROLL='1'
$env:DEPLOYMENTS_FILE="$PWD\packages\contracts\deployments\31337.json"; pnpm --filter @wi/coordinator dev
pnpm --filter @wi/indexer start -- --schema indexer   # GraphQL on http://localhost:42069/graphql, totals on /stats
```

Set `logging_collector = on` and `log_directory = 'log'` in `postgresql.conf` so the privacy test can also scan the server log file. In production use a managed PostgreSQL 16 (TLS, backups, point-in-time recovery) and point `DATABASE_URL` at it.

Coordinator options added in this stage: `CANARY_INTERVAL_MS` (canary probes, 0 = off) and `TRUST_PROXY` (which peers may set `X-Forwarded-For`; default `loopback`, list your load balancer / web server addresses in production; `true` is refused in production).

A real worker uses Ollama instead of `--mock`: `ollama pull llama3.2`, then `COORDINATOR_URL=ws://127.0.0.1:4010/worker pnpm --filter @wi/worker dev`. Without `DEV_AUTO_ENROLL`, bind the printed worker key on `/app/worker` (SIWE).

## Tests

| Suite | Command | Status |
|---|---|---|
| Contracts (unit, fuzz 1000 runs, invariants 128×64) | `cd packages/contracts; forge test` | 29 passing |
| Coordinator (ledger, redaction, Merkle↔Solidity, full HTTP+WS flow, SIWE, canaries, proxy trust) | `pnpm --filter @wi/coordinator test` | all passing (needs the local PostgreSQL; `TEST_DATABASE_URL` overrides the server, `SKIP_PG=1` skips the Postgres suites) |
| Store contract on real Postgres (a throwaway database per suite): ledger, concurrent holds, idempotent deposits, DB-level CHECKs | part of the above (`src/store/pg.int.test.ts`) | 12 passing |
| Privacy: markers through chat/system/image/error/cancel/invalid input, then scan every DB row, every trace-level log line and the Postgres log | part of the above (`src/privacy.int.test.ts`) | 3 passing; verified to fail on a planted log leak |
| On-chain deposit → credits (spawns anvil + forge deploy) | `$env:RUN_ANVIL='1'; pnpm --filter @wi/coordinator exec vitest run src/deposits.anvil.test.ts` | passing |
| Worker (signed auth, streaming, cancel, key file) | `pnpm --filter @wi/worker test` | 3 passing |
| Config / protocol | `pnpm test` | 10 passing |
| Web | `pnpm --filter @wi/web build` (typecheck + build) | passing |
| E2E (Playwright; starts coordinator, web and a mock worker on ports 4210/3210) | `pnpm --filter @wi/e2e e2e:install` once, then `pnpm e2e` | 5 passing: CSP + headers, streamed chat spends a free credit, HttpOnly session cookie, nothing kept in browser storage, proxy allow-list |
| Indexer | run against anvil + the local Postgres, then deposit | verified manually: a USDC deposit and a token deposit indexed, `/stats` counts the 30% burn |
| Load (k6) | see "Load test" | all thresholds pass locally |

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
| 12 | Mainnet deployment (Robinhood Chain) | script ready and dry-run on a local mainnet fork (`DeployMainnet.s.sol`); the real deploy is done by the owner, see "Robinhood Chain mainnet". No testnet config |
| 13 | Audit prep | threat model written (`docs/threat-model.md`) |

### Still open

- A shared queue and rate limits (for example Redis) for more than one coordinator replica; today both are in memory on one replica.
- Redundant sampling (send a share of real jobs to two workers and compare).
- The coordinator's own `DepositWatcher` and the Ponder indexer both read deposits; switching crediting to the indexer table is optional.
- CI has not run on GitHub yet.

## Load test

Runs k6 (install once: `winget install k6`) against a local coordinator. The coordinator trusts loopback as a proxy, so k6 can give each simulated user its own client IP through `X-Forwarded-For`:

```powershell
$env:PORT='4310'; $env:HOST='0.0.0.0'; $env:STORE='pg'; $env:DATABASE_URL='postgres://wi:wi-local-only@127.0.0.1:5432/wi'
$env:DEV_AUTO_ENROLL='1'; $env:TRUST_PROXY='loopback'; pnpm --filter @wi/coordinator dev
# start a few mock workers against ws://127.0.0.1:4310/worker (each with its own WI_WORKER_HOME), then:
k6 run -e API=http://127.0.0.1:4310 tests/load/k6.js
```

Local result (Postgres, 4 mock workers): 247 chats at up to 8 new users/s, all streamed to `done`, p95 354 ms; reads at 100 rps p95 2 ms with 0 errors; one IP hammering session creation got 37 × 429. Afterwards: 0 open credit holds, 0 negative balances. These numbers measure the coordinator only; mock workers answer in about 300 ms.

## Robinhood Chain mainnet

The project knows two chains only: local anvil (31337) and Robinhood Chain mainnet (4663). There is no testnet config.

| | Value | Source |
|---|---|---|
| chainId | 4663 | docs.robinhood.com/chain |
| RPC | https://rpc.mainnet.chain.robinhood.com | docs.robinhood.com/chain |
| Explorer | https://robinhoodchain.blockscout.com | docs.robinhood.com/chain/protocol-contracts |
| Gas | ETH | |
| Stablecoin | **USDG** (Global Dollar) `0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168`, 6 decimals, EIP-2612 permit | docs.robinhood.com/chain/contracts, Blockscout token API |

**Why USDG and not USDC:** the official token list has no USDC on Robinhood Chain. USDG is the only stablecoin listed. It has 6 decimals like USDC, so the contracts work unchanged (the `usdc` names in code mean "the USD stablecoin"). The address is pinned in `packages/config`; the web app and the coordinator refuse a deployment that uses another token. USDG is an upgradeable proxy whose issuer can **pause** it and **freeze** addresses: a paused USDG stops deposits and claims, and a frozen worker cannot claim.

Some networks intercept TLS for `*.robinhood.com` (this dev machine does). `https://robinhood.drpc.org` is a public alternative RPC that returned chainId 4663.

### Deploy (done by the owner, from the owner's wallet)

1. Create a Safe on Robinhood Chain (`MULTISIG`) and a separate hot wallet for the coordinator (`OPERATOR`). Use a hardware wallet or encrypted keystore for the deployer; never put a key in a file.
2. Fill `infra/mainnet/deploy.env.example` (load it into the shell), then simulate. A simulation writes `deployments/4663.dry-run.json` only:
   ```powershell
   cd packages/contracts
   forge script script/DeployMainnet.s.sol --rpc-url robinhood --sender <DEPLOYER> --ledger
   ```
3. Deploy (needs about 0.00035 ETH of gas at the fork's prices; check before sending) and verify on Blockscout:
   ```powershell
   forge script script/DeployMainnet.s.sol --rpc-url robinhood --sender <DEPLOYER> --ledger --broadcast --verify --verifier blockscout --verifier-url https://robinhoodchain.blockscout.com/api/
   ```
   This writes `deployments/4663.json`, with `startBlock` read from ArbSys (on Arbitrum chains `block.number` is the L1 block).
4. Configure the apps from `infra/mainnet/coordinator.env.example` and `infra/mainnet/web.env.example`. With `NODE_ENV=production` the coordinator refuses any chain but 4663, a local RPC, a missing deployments file, the memory store, and a deployment whose stablecoin is not USDG.

What the script sets up: a `TimelockController` (2-day delay, proposer/executor = Safe, self-administered) holds `DEFAULT_ADMIN` on every contract and is the treasury for the 30% share. `OPERATOR` gets only root posting, oracle keeper and slasher. `GUARDIAN` (default: the Safe) can pause; unpausing needs the timelock. The deployer keeps no role; the script asserts this. The full token supply goes to the Safe. No mock token and no minting of stablecoins.

Tested on a local fork of mainnet (`anvil --fork-url https://robinhood.drpc.org --chain-id 4663`, anvil test keys, no real funds): the script deployed, the role checks passed, a 10 USDG deposit split 7 to the distributor and 3 to the timelock, and the coordinator on chain 4663 credited a 5 USDG deposit as 50 credits after 12 confirmations.

### Production server (keystrata.xyz)

The site runs on a shared Ubuntu VPS behind Caddy (TLS) with `infra/vps`:

| Piece | Where |
|---|---|
| Web (Next standalone) | `miro-web.service`, 127.0.0.1:3400, release in `/opt/miro/current/web` |
| Coordinator | `miro-coordinator.service`, 127.0.0.1:4410, installed **disabled** until the mainnet contracts exist |
| Config and secrets | `/etc/miro/web.env`, `/etc/miro/coordinator.env` (DB password and JWT secret generated on the server, never in git) |
| Database | PostgreSQL 16 on the server, role and database `miro` |
| Proxy | Caddy site block `infra/vps/Caddyfile.keystrata`; workers will connect over `wss://keystrata.xyz/worker` |

`infra/vps/bootstrap.sh` ran once on the server. Every release goes out with:

```powershell
.\infra\vps\deploy.ps1
```

It builds the committed `HEAD` from `git archive` (local `.env` files never ship), uploads a versioned release to `/opt/miro/releases/<sha>`, switches `current`, restarts the services and keeps the last three releases for rollback (`ln -sfn /opt/miro/releases/<sha> /opt/miro/current`, then restart).

Going live on mainnet after the contract deploy:

1. Copy `packages/contracts/deployments/4663.json` to `/etc/miro/deployments/4663.json` on the server (`chown root:miro`, `chmod 640`).
2. Fill the three addresses in `infra/vps/web.build.env`, commit, and run `deploy.ps1` (the addresses are baked into the web bundle).
3. `systemctl enable --now miro-coordinator`, then check `journalctl -u miro-coordinator`.
4. Delete the `KEYSTRATA_PRELAUNCH=1` line from `/etc/miro/web.env` and `systemctl restart miro-web`. Until then the site shows "Launching soon on Robinhood Chain" and the API answers 503 `{"prelaunch": true}`.

### Hosted worker (operator-run)

`miro-worker.service` runs one worker on the server that answers with hosted APIs instead of a GPU. Keys live in `/etc/miro/llm.env`, the rest in `/etc/miro/worker.env`:

| Variable | Meaning |
|---|---|
| `NVIDIA_API_KEY`, `ANTHROPIC_API_KEY` | provider keys (never in git) |
| `NVIDIA_MODELS`, `ANTHROPIC_MODELS` | chat models to serve |
| `NVIDIA_IMAGE_MODELS` | image models, e.g. `black-forest-labs/flux.1-schnell`; empty = no image |
| `NVIDIA_VIDEO_MODELS` | video models, e.g. `nvidia/cosmos3-nano`; empty = no video |
| `HOSTED_DAILY_LIMIT`, `HOSTED_IMAGE_DAILY_LIMIT`, `HOSTED_VIDEO_DAILY_LIMIT` | jobs per day per provider (500, 100, 20) |

Image and video stay off for now: free users get 5 credits a day and a picture costs 10, so they open with paid credits. Before turning them on, check that the endpoints answer with your key (on 5 December 2026 the FLUX.1-schnell endpoint answered 504 after 5 minutes with `nvcf-status: errored`).

### Before real users

- External audit of the contracts (coverage is below the 95% target for the vault and distributor).
- `ManualPriceOracle` needs the operator to refresh the price within `MAX_ORACLE_AGE` (1 day) or token deposits revert; replace it with a TWAP once a pool exists.
- Payout roots are posted by the operator; monitor the challenge window and keep the guardian ready to pause.
- Run the coordinator with Postgres, a paid RPC, backups and alerting; Redis queue for more than one replica is still open.

## Design notes and known gaps

- Per-IP limits key on the client IP. The coordinator only believes `X-Forwarded-For` from `TRUST_PROXY` peers, and the web proxy forwards the nearest hop. (Before this stage it trusted the header from anyone, which let any client dodge the per-IP limits.)
- The session secret never touches page JS. The browser talks to `/api/c/*` on the web origin, which keeps the session in an HttpOnly cookie and forwards to the coordinator.
- Only paid credits fund worker earnings. Free daily credits are a subsidy.
- Token deposits burn 30% immediately. The 70% that goes to the treasury must be converted to USDC and sent to the distributor by an operator (USDC deposits fund the distributor directly).
- `ManualPriceOracle` is a keeper-set price with a ±20% per-update guard. Replace it with a TWAP adapter once a liquid pool exists.
- On a user cancel mid-stream the job is charged in full (`cancelCaptureBps`). Cancelling before any output is refunded.
