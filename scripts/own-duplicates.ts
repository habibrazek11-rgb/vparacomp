/**
 * Find VeraPara products listed twice in the catalogue (no competitor on the
 * VeraPara copy, competitors on the other one).
 *
 *   npm run duplicates:own -- --dry-run   # print what would be merged, change nothing
 *   npm run duplicates:own                # merge the safe pairs, store the others as proposals
 *   npm run duplicates:own -- --no-merge  # only refresh the proposals
 */
import "./_env";
import { closeDb, getDb } from "../lib/db/client";
import { refreshTaxonomyCounts } from "../lib/matching/engine";
import { findOwnDuplicates } from "../lib/matching/own-duplicates";
import { parseArgs } from "./_env";

async function main() {
  const { args } = parseArgs();
  const db = getDb();
  const dryRun = Boolean(args["dry-run"]);
  const r = await findOwnDuplicates(db, { autoMerge: !args["no-merge"], dryRun, log: (m) => console.log(`• ${m}`) });
  if (!dryRun && r.merged.length) await refreshTaxonomyCounts(db);
  console.log(`\n${r.scanned} produits VeraPara avec un doublon possible · ${r.merged.length} fusion(s)${dryRun ? " (simulation)" : ""} · ${r.proposed} proposition(s)`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(closeDb);
