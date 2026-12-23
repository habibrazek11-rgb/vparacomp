/**
 * Merge the certain duplicates of both lists: Tarifs › « Doublon à vérifier »
 * (VeraPara product listed twice) and /admin/doublons (similar products).
 * Checks: lib/matching/product-merge.ts.
 *
 *   npm run duplicates:merge -- --dry-run [--stats]   # print, change nothing
 *   npm run duplicates:merge                           # merge
 */
import "./_env";
import { sql } from "drizzle-orm";
import { closeDb, getDb } from "../lib/db/client";
import { refreshTaxonomyCounts } from "../lib/matching/engine";
import { mergePairs } from "../lib/matching/product-merge";
import { getDuplicateCandidates } from "../lib/queries/admin";
import { parseArgs } from "./_env";

async function main() {
  const { args } = parseArgs();
  const dryRun = Boolean(args["dry-run"]);
  const db = getDb();
  const log = (m: string) => console.log(`• ${m}`);

  const own = await db.execute<{ own_product_id: number; other_product_id: number }>(
    sql`select own_product_id, other_product_id from own_duplicate_candidates where status = 'pending' order by score desc`,
  );
  const s1 = new Map<string, number>();
  const r1 = await mergePairs(
    db,
    own.rows.map((r) => ({ a: r.own_product_id, b: r.other_product_id, target: r.own_product_id })),
    { dryRun, log, stats: s1 },
  );
  console.log(`\nDoublons VeraPara : ${r1.examined} proposition(s) · ${r1.merged} fusion(s)${dryRun ? " (simulation)" : ""}`);
  if (args.stats) console.table([...s1].sort((a, b) => b[1] - a[1]));

  const pairs = await getDuplicateCandidates(20000, 0.5);
  const s2 = new Map<string, number>();
  const r2 = await mergePairs(db, pairs.map((p) => ({ a: p.a_id, b: p.b_id })), { dryRun, log, stats: s2 });
  console.log(`\nDoublons du catalogue : ${r2.examined} paire(s) · ${r2.merged} fusion(s)${dryRun ? " (simulation)" : ""}`);
  if (args.stats) console.table([...s2].sort((a, b) => b[1] - a[1]));

  if (!dryRun && (r1.merged || r2.merged)) {
    await db.execute(sql`delete from own_duplicate_candidates d using products p where p.id in (d.own_product_id, d.other_product_id) and p.merged_into_id is not null`);
    await refreshTaxonomyCounts(db);
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(closeDb);
