-- Matches src/db/schema.ts. Applied idempotently by migrate.ts.
CREATE TABLE IF NOT EXISTS accounts (
  id text PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('session','apikey','wallet')),
  secret_hash text,
  chain_account_id text NOT NULL,
  wallet text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS accounts_secret_hash_uq ON accounts (secret_hash);
CREATE UNIQUE INDEX IF NOT EXISTS accounts_chain_account_uq ON accounts (chain_account_id);
CREATE UNIQUE INDEX IF NOT EXISTS accounts_wallet_uq ON accounts (wallet);

CREATE TABLE IF NOT EXISTS credit_balances (
  account_id text PRIMARY KEY REFERENCES accounts(id),
  free integer NOT NULL CONSTRAINT free_nonneg CHECK (free >= 0),
  free_day text NOT NULL,
  paid integer NOT NULL CONSTRAINT paid_nonneg CHECK (paid >= 0)
);

CREATE TABLE IF NOT EXISTS credit_holds (
  job_id text PRIMARY KEY,
  account_id text NOT NULL REFERENCES accounts(id),
  from_free integer NOT NULL,
  from_paid integer NOT NULL
);

CREATE TABLE IF NOT EXISTS credit_ledger (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  account_id text NOT NULL REFERENCES accounts(id),
  delta integer NOT NULL,
  reason text NOT NULL,
  ref text NOT NULL,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ledger_account_idx ON credit_ledger (account_id);

CREATE TABLE IF NOT EXISTS deposits (
  tx_hash text NOT NULL,
  log_index integer NOT NULL,
  chain_account_id text NOT NULL,
  asset text NOT NULL,
  amount text NOT NULL,
  usd_value_micro text NOT NULL,
  credits integer NOT NULL,
  block bigint NOT NULL,
  status text NOT NULL,
  PRIMARY KEY (tx_hash, log_index)
);

CREATE TABLE IF NOT EXISTS jobs (
  id text PRIMARY KEY,
  account_id text NOT NULL REFERENCES accounts(id),
  kind text NOT NULL,
  model text NOT NULL,
  cost integer NOT NULL,
  status text NOT NULL,
  worker_address text,
  tokens_out integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE INDEX IF NOT EXISTS jobs_account_idx ON jobs (account_id);
CREATE INDEX IF NOT EXISTS jobs_worker_idx ON jobs (worker_address);

CREATE TABLE IF NOT EXISTS workers (
  worker_address text PRIMARY KEY,
  wallet text NOT NULL,
  name text NOT NULL,
  banned boolean NOT NULL DEFAULT false,
  reputation real NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS earnings_accruals (
  job_id text PRIMARY KEY,
  wallet text NOT NULL,
  amount_micro_usdc bigint NOT NULL
);

CREATE TABLE IF NOT EXISTS payout_epochs (
  epoch integer PRIMARY KEY,
  root text NOT NULL,
  total_cumulative text NOT NULL,
  tx_hash text,
  status text NOT NULL,
  leaves jsonb NOT NULL
);

CREATE TABLE IF NOT EXISTS siwe_nonces (
  nonce text PRIMARY KEY,
  expires_at timestamptz NOT NULL
);
