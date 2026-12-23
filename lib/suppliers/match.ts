import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Database } from "../db/client";
import { products, settings, supplierItems, type SupplierItem } from "../db/schema";
import { deriveAttributes } from "../matching/attributes";
import { BrandResolver } from "../matching/brands";
import { scoreMatch, type Comparable } from "../matching/score";
import { expandAbbreviations } from "./parse";

/**
 * Attach wholesale supplier items to canonical products (built from the
 * retail stores). Unlike the store matcher this never creates products: a
 * supplier article with no retail equivalent simply stays unmatched.
 *
 * Order: valid barcode → fuzzy (pg_trgm) within the detected brand.
 * Hard conflicts (size, SPF, quantity, pack, shade, bundle) are never matched.
 * Manual decisions (manual / rejected) are never changed.
 */

type Candidate = {
  id: number;
  gtin: string | null;
  brand_id: number | null;
  core_name: string;
  normalized_name: string;
  size_value: number | null;
  size_unit: string | null;
  unit_count: number | null;
  pack_multiplier: number;
  is_bundle: boolean;
  spf: string | null;
  shade: string | null;
  sim: number;
};

const toComparable = (c: Candidate): Comparable => ({
  normalizedTitle: c.normalized_name,
  coreName: c.core_name,
  sizeValue: c.size_value,
  sizeUnit: c.size_unit,
  unitCount: c.unit_count,
  packMultiplier: c.pack_multiplier,
  isBundle: c.is_bundle,
  spf: c.spf,
  shade: c.shade,
  brandId: c.brand_id,
  gtin: c.gtin,
});

export interface SupplierMatchStats {
  processed: number;
  auto: number;
  review: number;
  unmatched: number;
}

export async function matchSupplierItems(
  db: Database,
  opts: { supplierId?: number; rematch?: boolean; itemIds?: number[]; log?: (msg: string) => void } = {},
): Promise<SupplierMatchStats> {
  // Fresh planner statistics: catalogues grow by thousands of rows per sync.
  await db.execute(sql`analyze products`);
  await db.execute(sql`analyze merchant_offers`);
  const brands = new BrandResolver(db);
  await brands.load();
  let auto = 0.86;
  let review = 0.66;
  for (const r of await db.select().from(settings).where(inArray(settings.key, ["suppliers.auto_threshold", "suppliers.review_threshold"]))) {
    if (r.key === "suppliers.auto_threshold") auto = Number(r.value) || auto;
    if (r.key === "suppliers.review_threshold") review = Number(r.value) || review;
  }

  const conds = [eq(supplierItems.status, "active")];
  if (opts.supplierId) conds.push(eq(supplierItems.supplierId, opts.supplierId));
  if (opts.itemIds?.length) conds.push(inArray(supplierItems.id, opts.itemIds));
  else if (opts.rematch) conds.push(inArray(supplierItems.matchStatus, ["unmatched", "pending_review", "auto"]));
  else conds.push(inArray(supplierItems.matchStatus, ["unmatched", "pending_review"]));
  const items = await db.select().from(supplierItems).where(and(...conds));

  // Products VeraPara sells: preferred when a duplicate product scores about the same.
  const ownRes = await db.execute<{ product_id: number }>(sql`select distinct o.product_id from merchant_offers o join merchants m on m.id = o.merchant_id
    where m.is_own_store and o.status = 'active' and o.product_id is not null`);
  const own = new Set(ownRes.rows.map((r) => r.product_id));

  const stats: SupplierMatchStats = { processed: 0, auto: 0, review: 0, unmatched: 0 };
  for (const item of items) {
    const outcome = await matchOne(db, brands, item, auto, review, own);
    stats.processed++;
    stats[outcome]++;
    if (opts.log && stats.processed % 1000 === 0) opts.log(`Rapprochement fournisseur : ${stats.processed}/${items.length}`);
  }
  return stats;
}

/** How much lower a VeraPara product may score and still win over a duplicate product only other stores sell. */
const OWN_PREFERENCE = 0.08;

async function matchOne(
  db: Database,
  brands: BrandResolver,
  item: SupplierItem,
  autoThreshold: number,
  reviewThreshold: number,
  own: Set<number>,
): Promise<"auto" | "review" | "unmatched"> {
  const expanded = expandAbbreviations(item.title);
  const brandId = brands.detect(expanded);
  const brandName = brandId ? brands.nameOf(brandId) : null;
  const attrs = deriveAttributes(expanded, brandName);
  const comparable: Comparable = { ...attrs, brandId, gtin: item.gtin };

  const save = (patch: Partial<typeof supplierItems.$inferInsert>) =>
    db.update(supplierItems).set({ brandId, updatedAt: sql`now()`, ...patch }).where(eq(supplierItems.id, item.id));

  // 1. Barcode (only checksum-valid global codes are stored in `gtin`).
  if (item.gtin) {
    const [p] = await db.select().from(products).where(and(eq(products.gtin, item.gtin), isNull(products.mergedIntoId)));
    if (p) {
      const s = scoreMatch(comparable, {
        normalizedTitle: p.normalizedName,
        coreName: p.coreName,
        sizeValue: p.sizeValue,
        sizeUnit: p.sizeUnit,
        unitCount: p.unitCount,
        packMultiplier: p.packMultiplier,
        isBundle: p.isBundle,
        spf: p.spf,
        shade: p.shade,
        brandId: p.brandId,
        gtin: p.gtin,
      });
      if (!s.conflicts.some((c) => /contenances|lots|coffret|SPF|quantités/.test(c))) {
        await save({ productId: p.id, matchStatus: "auto", matchMethod: "gtin", matchConfidence: 1, candidateProductId: null, matchReasons: ["code-barres identique", ...s.reasons] });
        return "auto";
      }
    }
  }

  // 2. Fuzzy within the brand (or global trigram search when no brand is detected).
  if (attrs.coreName.length < 3) {
    await save({ productId: null, matchStatus: "unmatched", matchMethod: null, matchConfidence: null, candidateProductId: null, matchReasons: ["désignation trop courte"] });
    return "unmatched";
  }
  const res = await db.execute<Candidate>(sql`
    select p.id, p.gtin, p.brand_id, p.core_name, p.normalized_name, p.size_value, p.size_unit, p.unit_count,
           p.pack_multiplier, p.is_bundle, p.spf, p.shade, similarity(p.core_name, ${attrs.coreName}) as sim
    from products p
    where p.merged_into_id is null and p.offer_count > 0
      ${brandId ? sql`and (p.brand_id = ${brandId} or (p.brand_id is null and p.core_name % ${attrs.coreName}))` : sql`and p.core_name % ${attrs.coreName}`}
    order by sim desc
    limit 12`);

  let best: { c: Candidate; score: ReturnType<typeof scoreMatch> } | null = null;
  let bestOwn: { c: Candidate; score: ReturnType<typeof scoreMatch> } | null = null;
  const consider = (c: Candidate, s: ReturnType<typeof scoreMatch>) => {
    if (s.conflicts.length) return;
    if (!best || s.score > best.score.score) best = { c, score: s };
    if (own.has(c.id) && (!bestOwn || s.score > bestOwn.score.score)) bestOwn = { c, score: s };
  };
  for (const c of res.rows) consider(c, scoreMatch(comparable, toComparable(c), Number(c.sim)));

  // Each store names the product differently (and some reuse the distributor's
  // designations): also compare with every store title of the brand's products.
  const offers = await db.execute<Candidate & { title: string }>(sql`
    select o.product_id as id, p.gtin, p.brand_id, o.title, o.normalized_title, o.size_value, o.size_unit, o.unit_count,
           o.pack_multiplier, o.is_bundle, o.spf, o.shade, similarity(o.normalized_title, ${attrs.normalizedTitle}) as sim
    from merchant_offers o join products p on p.id = o.product_id
    where o.status = 'active' and p.merged_into_id is null
      ${brandId ? sql`and p.brand_id = ${brandId}` : sql`and o.normalized_title % ${attrs.normalizedTitle}`}
    order by sim desc
    limit 30`);
  for (const o of offers.rows) {
    const oa = deriveAttributes(o.title, brandName);
    consider(o, scoreMatch(comparable, { ...oa, sizeValue: o.size_value ?? oa.sizeValue, sizeUnit: o.size_unit ?? oa.sizeUnit, brandId: o.brand_id, gtin: o.gtin }));
  }

  const top = best as { c: Candidate; score: ReturnType<typeof scoreMatch> } | null;
  const topOwn = bestOwn as { c: Candidate; score: ReturnType<typeof scoreMatch> } | null;
  // Duplicate products (same item listed twice) are common: attach to the one VeraPara sells, so it gets a cost.
  const chosen = top && topOwn && topOwn.score.score >= top.score.score - OWN_PREFERENCE ? topOwn : top;
  if (chosen && chosen.score.score >= autoThreshold) {
    await save({ productId: chosen.c.id, matchStatus: "auto", matchMethod: "fuzzy", matchConfidence: chosen.score.score, candidateProductId: null, matchReasons: chosen.score.reasons });
    return "auto";
  }
  if (chosen && chosen.score.score >= reviewThreshold) {
    await save({ productId: null, matchStatus: "pending_review", matchMethod: "fuzzy", matchConfidence: chosen.score.score, candidateProductId: chosen.c.id, matchReasons: chosen.score.reasons });
    return "review";
  }
  await save({ productId: null, matchStatus: "unmatched", matchMethod: null, matchConfidence: chosen?.score.score ?? null, candidateProductId: null, matchReasons: [] });
  return "unmatched";
}
