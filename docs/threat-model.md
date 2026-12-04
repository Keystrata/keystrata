# Threat model

| Threat | Mitigation in this repo | Residual risk / TODO |
|---|---|---|
| Malicious worker reads prompts | Unavoidable for plaintext inference; workers never see session ids, IPs or account ids; jobs carry only model + content | TEE workers, reputation-gated routing for sensitive tiers |
| Worker returns garbage / never answers | Credits held, not captured, until `done`; heartbeat (20 s) + deadline timers; reassign once; reputation decay; ban; on-chain `WorkerRegistry.slash` (burns stake) | Canary jobs done (known-answer probes, indistinguishable on the wire, quarantine after 3 failures; a worker that answers probes honestly but cheats on real jobs is not caught). Redundant sampling not implemented yet |
| Spoofed worker messages | Signed challenge on connect (EIP-191, worker key); messages for jobs not owned by the connection are ignored; Zod validation; per-connection rate limit; 16 MiB frame cap | |
| Someone claims a worker as theirs | Worker key bound to wallet only via SIWE-authenticated `/v1/workers/enroll`; rebinding to another wallet refused | |
| SIWE replay | Single-use nonce (10 min TTL), domain + chainId + expiry checks, JWT 15 min | Refresh tokens not implemented (re-sign instead) |
| Session theft via XSS | Session secret lives only in an HttpOnly, SameSite=Strict cookie behind a same-origin proxy; nonce-based CSP; no third-party scripts | |
| Free-credit farming (Sybil) | 5 free credits/day/session; IP rate limits (X-Forwarded-For honoured only from `TRUST_PROXY` peers); API keys capped 5/hour/IP | Proof-of-work/Turnstile at session creation not implemented |
| Oracle manipulation on token deposits | `ManualPriceOracle` with max-change-per-update guard + staleness check in the vault | Replace with a DEX TWAP adapter once a liquid pool exists on the target chain |
| Payout root fraud (coordinator compromise) | Roots are claimable only after a challenge window; GUARDIAN can veto; claims are cumulative so a vetoed root can be re-posted correctly | Root poster should be a multisig/KMS relayer |
| Admin key compromise | DEFAULT_ADMIN handed to a TimelockController in the deploy script | Deployer still holds operational roles in the anvil script; production script must split roles |
| Deposit reorgs | Watcher reads only up to head − confirmations; idempotent by (txHash, logIndex) | Deposits to an unknown `accountId` are skipped (memory store) and need a replay tool |
| Prompt content at rest | No content columns (enforced by `schema.test.ts`); log redaction (enforced by `log.test.ts`); privacy integration test scans every DB row, every trace-level log line and the Postgres server log | covered by `privacy.int.test.ts` |
