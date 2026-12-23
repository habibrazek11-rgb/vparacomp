/**
 * Validate the obvious match proposals of /admin/correspondances.
 *
 *   npm run matches:auto -- --dry-run   # print what would be validated, change nothing
 *   npm run matches:auto                # validate them
 */
import "./_env";
import { closeDb, getDb } from "../lib/db/client";
import { autoResolveMatches } from "../lib/matching/auto-review";
import { refreshTaxonomyCounts } from "../lib/matching/engine";
import { parseArgs } from "./_env";

async function main() {
  const { args } = parseArgs();
  const dryRun = Boolean(args["dry-run"]);
  const db = getDb();
  const stats = new Map<string, number>();
  const r = await autoResolveMatches(db, { dryRun, stats, log: (m) => console.log(`• ${m}`) });
  if (args.stats) console.table([...stats].sort((a, b) => b[1] - a[1]).slice(0, 25));
  if (!dryRun && r.approved.length) await refreshTaxonomyCounts(db);
  console.log(`\n${r.pending} proposition(s) examinée(s) · ${r.approved.length} validée(s) · ${r.rejected.length} refusée(s) (différence objective)${dryRun ? " (simulation)" : ""}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(closeDb);
