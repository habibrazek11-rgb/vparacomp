/**
 * Wholesale supplier synchronisation (private purchase prices).
 *
 *   npm run supplier:sync                         # every active supplier
 *   npm run supplier:sync -- --supplier=santeaccess
 *   npm run supplier:sync -- --skip-matching
 *   npm run supplier:match [-- --rematch]         # re-run matching only
 *   npm run supplier:probe [-- --limit=20]        # dry run: no database, prints parsed rows
 */
import "./_env";
import { eq } from "drizzle-orm";
import { closeDb, getDb } from "../lib/db/client";
import { suppliers } from "../lib/db/schema";
import { formatTnd } from "../lib/money";
import { matchSupplierItems } from "../lib/suppliers/match";
import { getSupplierAdapter, SUPPLIERS } from "../lib/suppliers/registry";
import { syncSupplier } from "../lib/suppliers/sync";
import { parseArgs } from "./_env";

async function main() {
  const { args, positional } = parseArgs();
  const mode = positional[0] ?? "sync";
  const log = (m: string) => console.log(`• ${m}`);

  if (mode === "probe") {
    const slug = String(args.supplier ?? SUPPLIERS[0].slug);
    const cfg = SUPPLIERS.find((s) => s.slug === slug);
    if (!cfg) throw new Error(`Fournisseur « ${slug} » inconnu`);
    const rows = await getSupplierAdapter(cfg.adapterKey).fetchCatalogue(log);
    const limit = Number(args.limit ?? 15);
    console.table(
      rows.slice(0, limit).map((r) => ({
        code: r.code,
        designation: r.title.slice(0, 50),
        ht: formatTnd(r.priceHtMillimes),
        tva: r.vatPercent,
        ttc: formatTnd(r.priceTtcMillimes),
        promo: r.promoBuyQty ? `${r.promoBuyQty}+${r.promoFreeQty}` : "",
        cout_reel: formatTnd(r.effectiveCostMillimes),
        dispo: r.availability + (r.stockLimited ? " (limité)" : ""),
      })),
    );
    const promos = rows.filter((r) => r.promoBuyQty).length;
    console.log(`${rows.length} articles, ${promos} avec promotion, ${rows.filter((r) => r.availability === "in_stock").length} disponibles.`);
    return;
  }

  const db = getDb();
  let list = await db.select().from(suppliers).where(eq(suppliers.isActive, true));
  if (typeof args.supplier === "string") list = list.filter((s) => s.slug === args.supplier);
  if (!list.length) throw new Error("Aucun fournisseur actif (lancez npm run db:migrate pour les créer).");

  if (mode === "match") {
    for (const s of list) {
      const r = await matchSupplierItems(db, { supplierId: s.id, rematch: Boolean(args.rematch), log });
      console.log(`${s.name} :`, r);
    }
    return;
  }

  const results = [];
  for (const s of list) results.push(await syncSupplier(db, s, { log, skipMatching: Boolean(args["skip-matching"]) }));
  console.table(results.map(({ match, ...r }) => ({ ...r, matched: match?.auto, review: match?.review, unmatched: match?.unmatched })));
  if (results.some((r) => r.status !== "ok")) process.exitCode = 1;
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
