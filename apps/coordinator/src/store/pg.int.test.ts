/**
 * PgStore against a real Postgres, in a throwaway database (see src/test/pg.ts).
 * Skipped when SKIP_PG=1.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PgStore } from "./pg.js";
import { migrate } from "../db/migrate.js";
import { storeContract } from "./contract.js";
import { createTestDatabase, SKIP_PG, type TestDatabase } from "../test/pg.js";

describe.skipIf(SKIP_PG)("PgStore (postgres)", () => {
  let db: TestDatabase;

  beforeAll(async () => {
    db = await createTestDatabase();
    await migrate(db.pool);
    await migrate(db.pool); // idempotent
  }, 60_000);

  afterAll(async () => {
    await db?.drop();
  });

  storeContract(() => new PgStore(db.pool));

  it("has no column that could hold prompt or response content (live schema)", async () => {
    const { rows } = await db.pool.query(`SELECT table_name, column_name FROM information_schema.columns WHERE table_schema='public'`);
    const bad = rows.filter((r) => /prompt|content|message|output|response|completion/i.test(r.column_name));
    expect(bad).toEqual([]);
  });

  it("rejects negative balances at the database level", async () => {
    const store = new PgStore(db.pool);
    const { rows } = await db.pool.query(`INSERT INTO accounts (id, kind, chain_account_id) VALUES ('neg','session','0xneg') RETURNING id`);
    await store.balance(rows[0].id, "2026-12-03");
    await expect(db.pool.query(`UPDATE credit_balances SET paid=-1 WHERE account_id='neg'`)).rejects.toThrow(/paid_nonneg/);
  });
});
