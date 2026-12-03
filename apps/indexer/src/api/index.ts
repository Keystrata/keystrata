import { Hono } from "hono";
import { graphql } from "ponder";
import { db } from "ponder:api";
import schema from "ponder:schema";
import { eq } from "ponder";

const app = new Hono();

/** Public, read-only GraphQL over the indexed tables. */
app.use("/graphql", graphql({ db, schema }));

/** Aggregate protocol stats for dashboards. */
app.get("/stats", async (c) => {
  const [row] = await db.select().from(schema.protocolStats).where(eq(schema.protocolStats.id, "global"));
  const s = row ?? { depositCount: 0, depositedUsdMicro: 0n, toWorkersUsdcMicro: 0n, tokenBurned: 0n, claimedUsdcMicro: 0n };
  return c.json({
    depositCount: s.depositCount,
    depositedUsdMicro: s.depositedUsdMicro.toString(),
    tokenBurned: s.tokenBurned.toString(),
    claimedUsdcMicro: s.claimedUsdcMicro.toString(),
  });
});

export default app;
