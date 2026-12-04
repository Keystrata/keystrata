/**
 * Throwaway Postgres databases for integration tests.
 *
 * TEST_DATABASE_URL points at a server where the user may CREATE DATABASE (locally the native dev server,
 * in CI the workflow's postgres service). Each suite gets its own freshly created database, dropped again
 * afterwards, so suites never see each other's rows or the dev data. SKIP_PG=1 skips the suites.
 */
import { randomBytes } from "node:crypto";
import pg from "pg";

export const PG_ADMIN_URL = process.env.TEST_DATABASE_URL ?? "postgres://wi:wi-local-only@127.0.0.1:5432/postgres";
export const SKIP_PG = process.env.SKIP_PG === "1";

export interface TestDatabase {
  url: string;
  pool: pg.Pool;
  /** The server's own log text when it can be read (logging_collector on and a privileged role), else null. */
  serverLog(): Promise<string | null>;
  drop(): Promise<void>;
}

export async function createTestDatabase(): Promise<TestDatabase> {
  const name = `wi_test_${randomBytes(6).toString("hex")}`;
  const admin = new pg.Client({ connectionString: PG_ADMIN_URL });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name}`);
  await admin.end();

  const url = new URL(PG_ADMIN_URL);
  url.pathname = `/${name}`;
  const pool = new pg.Pool({ connectionString: url.toString(), max: 10 });

  return {
    url: url.toString(),
    pool,
    async serverLog() {
      try {
        const { rows } = await pool.query<{ f: string | null }>("SELECT pg_current_logfile() AS f");
        if (!rows[0]?.f) return null;
        const { rows: text } = await pool.query<{ t: string }>("SELECT pg_read_file($1) AS t", [rows[0].f]);
        return text[0]?.t ?? null;
      } catch {
        return null; // not allowed to read server files
      }
    },
    async drop() {
      await pool.end();
      const c = new pg.Client({ connectionString: PG_ADMIN_URL });
      await c.connect();
      await c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      await c.end();
    },
  };
}
