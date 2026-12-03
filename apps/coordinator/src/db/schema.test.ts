import { describe, expect, it } from "vitest";
import { getTableColumns, isTable } from "drizzle-orm";
import * as schema from "./schema.js";

const FORBIDDEN = /prompt|content|message|text_out|output|response|completion/i;

describe("db schema privacy", () => {
  it("has no column that could hold prompt or response content", () => {
    for (const t of Object.values(schema)) {
      if (!isTable(t)) continue;
      for (const [name, col] of Object.entries(getTableColumns(t))) {
        expect(FORBIDDEN.test(name) || FORBIDDEN.test(col.name), `${col.name}`).toBe(false);
      }
    }
  });
});
