import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type pg from "pg";

const DIR = join(dirname(fileURLToPath(import.meta.url)), "migrations");

/** Applies every migration in order inside one transaction. Migrations are written to be idempotent. */
export async function migrate(pool: pg.Pool, dir = DIR) {
  const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(424242)"); // one migrator at a time across replicas
    for (const f of files) await client.query(readFileSync(join(dir, f), "utf8"));
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}
