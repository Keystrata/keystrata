/**
 * PgStore against a real Postgres started by Testcontainers. Needs a running Docker engine.
 * Skipped when SKIP_DOCKER=1.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import pg from "pg";
import { PgStore } from "./pg.js";
import { migrate } from "../db/migrate.js";
import { storeContract } from "./contract.js";

const SKIP = process.env.SKIP_DOCKER === "1";

describe.skipIf(SKIP)("PgStore (testcontainers)", () => {
  let container: StartedPostgreSqlContainer;
  let pool: pg.Pool;

  beforeAll(async () => {
    container = await new PostgreSqlContainer("postgres:16-alpine").start();
    pool = new pg.Pool({ connectionString: container.getConnectionUri(), max: 10 });
    await migrate(pool);
    await migrate(pool); // idempotent
  }, 180_000);

  afterAll(async () => {
    await pool?.end();
    await container?.stop();
  });

  storeContract(() => new PgStore(pool));

  it("has no column that could hold prompt or response content (live schema)", async () => {
    const { rows } = await pool.query(`SELECT table_name, column_name FROM information_schema.columns WHERE table_schema='public'`);
    const bad = rows.filter((r) => /prompt|content|message|output|response|completion/i.test(r.column_name));
    expect(bad).toEqual([]);
  });

  it("rejects negative balances at the database level", async () => {
    const store = new PgStore(pool);
    const { rows } = await pool.query(`INSERT INTO accounts (id, kind, chain_account_id) VALUES ('neg','session','0xneg') RETURNING id`);
    await store.balance(rows[0].id, "2026-12-03");
    await expect(pool.query(`UPDATE credit_balances SET paid=-1 WHERE account_id='neg'`)).rejects.toThrow(/paid_nonneg/);
  });
});
