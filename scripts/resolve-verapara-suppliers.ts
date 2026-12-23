import "./_env";
import { closeDb, getDb } from "../lib/db/client";
import { resolveVeraParaSupplierItems } from "../lib/suppliers/vera-resolve";

/**
 * Link VeraPara products without a purchase price to their Santé Access article.
 *   npm run suppliers:verapara -- --dry-run   (show decisions, write nothing)
 */
async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const verbose = process.argv.includes("--verbose");
  const r = await resolveVeraParaSupplierItems(getDb(), { dryRun, photos: !process.argv.includes("--no-photos"), log: console.log });
  console.log(`${dryRun ? "[simulation] " : ""}${r.scanned} produit(s) · ${r.linked.length} lié(s) · ${r.proposed.length} proposé(s) · ${r.none} sans article · ${r.withdrawn} ancienne(s) proposition(s) retirée(s)`);
  if (verbose) {
    for (const l of r.linked) console.log(`LIÉ    ${l.score.toFixed(2)} ${l.how.padEnd(15)} ${l.product.slice(0, 55).padEnd(55)} ⇐ ${l.item}`);
    for (const l of r.proposed) console.log(`PROPOS ${l.score.toFixed(2)} ${l.how.padEnd(15)} ${l.product.slice(0, 55).padEnd(55)} ⇐ ${l.item}`);
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(closeDb);
