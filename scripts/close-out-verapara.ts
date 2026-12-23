/**
 * Empty the review lists for the products sold by VeraPara: every pending
 * correspondence and « Doublon à vérifier » proposal on them is validated (same
 * barcode / same name / near-identical name, no real difference) or refused.
 *
 *   npm run verapara:close-out -- --dry-run   # print each decision, change nothing
 *   npm run verapara:close-out
 */
import "./_env";
import { closeDb, getDb } from "../lib/db/client";
import { closeOutVeraParaMatches } from "../lib/matching/auto-review";
import { refreshTaxonomyCounts } from "../lib/matching/engine";
import { closeOutCatalogPairs, closeOutOwnDuplicates } from "../lib/matching/product-merge";
import { getDuplicateCandidates } from "../lib/queries/admin";
import { parseArgs } from "./_env";

async function main() {
  const { args } = parseArgs();
  const dryRun = Boolean(args["dry-run"]);
  const db = getDb();
  const log = (m: string) => console.log(m);
  const d = await closeOutOwnDuplicates(db, { dryRun, log });
  console.log(`\nDoublons VeraPara : ${d.examined} proposition(s) · ${d.merged} fusion(s) · ${d.refused} refus${dryRun ? " (simulation)" : ""}\n`);
  const m = await closeOutVeraParaMatches(db, { dryRun, log });
  console.log(`\nCorrespondances VeraPara : ${m.examined} · ${m.approved} validée(s) · ${m.refused} refusée(s)${dryRun ? " (simulation)" : ""}`);
  // /admin/doublons, VeraPara scope (repeat: a merge can surface a new pair).
  for (let pass = 1; pass <= (dryRun ? 1 : 3); pass++) {
    const pairs = await getDuplicateCandidates(20000, 0.55, true);
    if (!pairs.length) break;
    const c = await closeOutCatalogPairs(db, pairs.map((p) => ({ a: p.a_id, b: p.b_id })), { dryRun, log });
    console.log(`\nDoublons du catalogue (VeraPara), passe ${pass} : ${c.examined} paire(s) · ${c.merged} fusion(s) · ${c.dismissed} marquée(s) différentes${dryRun ? " (simulation)" : ""}`);
  }
  if (!dryRun) await refreshTaxonomyCounts(db);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(closeDb);
