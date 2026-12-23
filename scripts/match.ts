/**
 * Canonical product matching.
 *   npm run match:products                  # match offers without product
 *   npm run match:products -- --rematch     # re-evaluate automatic matches (manual decisions are kept)
 *   npm run match:products -- --merchant=paraland
 */
import "./_env";
import { eq } from "drizzle-orm";
import { closeDb, getDb } from "../lib/db/client";
import { merchants } from "../lib/db/schema";
import { Matcher, refreshProductAggregates, refreshTaxonomyCounts } from "../lib/matching/engine";
import { evaluatePriceAlerts } from "../lib/alerts";
import { parseArgs } from "./_env";

async function main() {
  const { args } = parseArgs();
  const db = getDb();
  let merchantId: number | undefined;
  if (typeof args.merchant === "string") {
    const [m] = await db.select().from(merchants).where(eq(merchants.slug, args.merchant));
    if (!m) throw new Error(`Marchand inconnu : ${args.merchant}`);
    merchantId = m.id;
  }
  const matcher = new Matcher(db);
  const t0 = Date.now();
  const stats = await matcher.matchPending({
    merchantId,
    rematch: Boolean(args.rematch),
    limit: args.limit ? Number(args.limit) : undefined,
    onProgress: (n) => process.stdout.write(`\r${n} offres…`),
  });
  await refreshProductAggregates(db, matcher.touchedProducts);
  await refreshTaxonomyCounts(db);
  const alerts = await evaluatePriceAlerts(db);
  console.log(`\nTerminé en ${Math.round((Date.now() - t0) / 1000)} s`);
  console.table({ ...stats, alertesDeclenchees: alerts });
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
