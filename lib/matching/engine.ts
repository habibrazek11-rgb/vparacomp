import { and, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import type { Database } from "../db/client";
import { categories, merchantOffers, productMatches, products, settings } from "../db/schema";
import { slugify } from "../text/normalize";
import { cleanTitle, deriveAttributes, type ProductAttributes } from "./attributes";
import { BrandResolver } from "./brands";
import { CATEGORY_RULES, OTHER_CATEGORY, classifyCategory } from "./category";
import { scoreMatch, type Comparable } from "./score";

export interface MatchOutcome {
  offerId: number;
  productId: number;
  status: "auto" | "pending_review" | "manual" | "skipped";
  method: "gtin" | "reference" | "fuzzy" | "new_product" | "manual";
  confidence: number;
  createdProduct: boolean;
}

type OfferRow = typeof merchantOffers.$inferSelect;
type CandidateRow = {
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
  same_merchant: boolean;
};

function toComparable(c: CandidateRow): Comparable {
  return {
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
  };
}

export class Matcher {
  private brands: BrandResolver;
  private categoryIds = new Map<string, number>();
  private autoThreshold = 0.9;
  private reviewThreshold = 0.72;
  private ready = false;
  readonly touchedProducts = new Set<number>();

  constructor(private readonly db: Database) {
    this.brands = new BrandResolver(db);
  }

  async init() {
    if (this.ready) return;
    await this.brands.load();
    const rows = await this.db.select().from(settings).where(inArray(settings.key, ["matching.auto_threshold", "matching.review_threshold"]));
    for (const r of rows) {
      if (r.key === "matching.auto_threshold") this.autoThreshold = Number(r.value) || this.autoThreshold;
      if (r.key === "matching.review_threshold") this.reviewThreshold = Number(r.value) || this.reviewThreshold;
    }
    for (const c of [...CATEGORY_RULES, OTHER_CATEGORY]) {
      await this.db.insert(categories).values({ name: c.name, normalizedName: c.slug, slug: c.slug }).onConflictDoNothing();
    }
    for (const c of await this.db.select({ id: categories.id, slug: categories.slug }).from(categories)) this.categoryIds.set(c.slug, c.id);
    this.ready = true;
  }

  /** Match one offer to a canonical product, creating the product if needed. */
  async matchOffer(offerId: number, opts: { force?: boolean; overrideManual?: boolean } = {}): Promise<MatchOutcome | null> {
    await this.init();
    const [offer] = await this.db.select().from(merchantOffers).where(eq(merchantOffers.id, offerId));
    if (!offer) return null;
    const locked = offer.matchStatus === "manual" && !opts.overrideManual;
    if (offer.productId && (locked || (!opts.force && offer.matchStatus === "auto"))) {
      return { offerId, productId: offer.productId, status: "skipped", method: offer.matchMethod ?? "manual", confidence: offer.matchConfidence ?? 1, createdProduct: false };
    }

    const brandId = (await this.brands.resolve(offer.brandRaw)) ?? this.brands.detect(offer.title);
    // When the brand was detected from the title, strip it from the core name too.
    const brandName = offer.brandRaw ?? (brandId ? this.brands.nameOf(brandId) : null);
    const attrs = deriveAttributes(offer.title, brandName);
    const comparable: Comparable = { ...attrs, brandId, gtin: offer.gtin };

    // 1. Barcode
    let gtinConflict: { productId: number; reasons: string[] } | null = null;
    if (offer.gtin) {
      const [p] = await this.db
        .select()
        .from(products)
        .where(and(eq(products.gtin, offer.gtin), isNull(products.mergedIntoId)));
      if (p) {
        const s = scoreMatch(comparable, { ...productComparable(p) });
        const hard = s.conflicts.filter((c) => /contenances|lots|coffret|SPF|quantités/.test(c));
        if (!hard.length) return this.assign(offer, p.id, "auto", "gtin", 1, ["code-barres identique", ...s.reasons], brandId);
        // Same barcode but different size/pack: never merge automatically. Keep
        // looking (another store may already list this exact variant) and
        // queue the barcode product for manual review.
        gtinConflict = { productId: p.id, reasons: ["code-barres identique", ...hard] };
      }
    }

    // 2. Manufacturer reference within the same brand
    if (offer.manufacturerRef && brandId && offer.manufacturerRef.length >= 4) {
      const [p] = await this.db
        .select()
        .from(products)
        .where(and(eq(products.manufacturerRef, offer.manufacturerRef), eq(products.brandId, brandId), isNull(products.mergedIntoId)));
      if (p) {
        const s = scoreMatch(comparable, productComparable(p));
        if (!s.conflicts.length) return this.assign(offer, p.id, "auto", "reference", 0.95, ["référence fabricant identique", ...s.reasons], brandId);
      }
    }

    // 3. Fuzzy (pg_trgm) within the brand
    const candidates = await this.fuzzyCandidates(attrs, brandId, offer.merchantId, offer.id);
    let best: { row: CandidateRow; score: ReturnType<typeof scoreMatch> } | null = null;
    for (const row of candidates) {
      const s = scoreMatch(comparable, toComparable(row), Number(row.sim));
      if (row.same_merchant) s.conflicts.push("déjà proposé par ce marchand");
      // Candidates with a hard conflict (size, SPF, pack, shade, barcode…) are never proposed.
      if (s.conflicts.length) continue;
      if (!best || s.score > best.score.score) best = { row, score: s };
    }

    if (best && !best.score.conflicts.length && best.score.score >= this.autoThreshold) {
      if (gtinConflict) await this.recordCandidate(offer.id, gtinConflict.productId, 0.8, "gtin", gtinConflict.reasons);
      return this.assign(offer, best.row.id, "auto", "fuzzy", best.score.score, best.score.reasons, brandId);
    }

    if (gtinConflict) {
      const { id: created, isNew } = await this.ownOrNewProduct(offer, attrs, brandId, { withGtin: false });
      await this.recordCandidate(offer.id, gtinConflict.productId, 0.8, "gtin", gtinConflict.reasons);
      return this.assign(offer, created, "pending_review", "new_product", 0.8, gtinConflict.reasons.slice(1), brandId, isNew);
    }

    const { id: created, isNew } = await this.ownOrNewProduct(offer, attrs, brandId, { withGtin: true });
    if (best && best.score.score >= this.reviewThreshold) {
      await this.recordCandidate(offer.id, best.row.id, best.score.score, "fuzzy", [...best.score.reasons, ...best.score.conflicts]);
      return this.assign(offer, created, "pending_review", "new_product", best.score.score, best.score.conflicts, brandId, isNew);
    }
    return this.assign(offer, created, "auto", "new_product", 1, [isNew ? "nouveau produit" : "produit conservé"], brandId, isNew);
  }

  private async fuzzyCandidates(attrs: ProductAttributes, brandId: number | null, merchantId: number, offerId: number): Promise<CandidateRow[]> {
    if (attrs.coreName.length < 3) return [];
    const brandFilter = brandId ? sql`and (p.brand_id = ${brandId} or p.brand_id is null)` : sql``;
    const res = await this.db.execute<CandidateRow>(sql`
      select p.id, p.gtin, p.brand_id, p.core_name, p.normalized_name, p.size_value, p.size_unit, p.unit_count,
             p.pack_multiplier, p.is_bundle, p.spf, p.shade,
             similarity(p.core_name, ${attrs.coreName}) as sim,
             exists (select 1 from merchant_offers o where o.product_id = p.id and o.merchant_id = ${merchantId}
                     and o.id <> ${offerId} and o.status = 'active') as same_merchant
      from products p
      where p.merged_into_id is null and p.core_name % ${attrs.coreName} ${brandFilter}
        -- a candidate must hold at least one other offer (never an empty or self-only product)
        and exists (select 1 from merchant_offers o2 where o2.product_id = p.id and o2.id <> ${offerId} and o2.status in ('active', 'missing'))
      order by sim desc
      limit 8`);
    return res.rows;
  }

  private async recordCandidate(offerId: number, productId: number, score: number, method: "gtin" | "fuzzy", reasons: string[]) {
    await this.db
      .insert(productMatches)
      .values({ offerId, productId, score, method, status: "pending", reasons })
      .onConflictDoUpdate({
        target: [productMatches.offerId, productMatches.productId],
        set: { score, reasons, updatedAt: sql`now()` },
        where: sql`${productMatches.status} = 'pending'`,
      });
  }

  private async assign(
    offer: OfferRow,
    productId: number,
    status: "auto" | "pending_review",
    method: MatchOutcome["method"],
    confidence: number,
    reasons: string[],
    brandId: number | null,
    createdProduct = false,
  ): Promise<MatchOutcome> {
    const previous = offer.productId;
    await this.db
      .update(merchantOffers)
      .set({ productId, matchStatus: status, matchMethod: method, matchConfidence: confidence, brandId, updatedAt: sql`now()` })
      .where(eq(merchantOffers.id, offer.id));
    await this.db.execute(sql`update price_history set product_id = ${productId} where offer_id = ${offer.id} and product_id is distinct from ${productId}`);
    if (method !== "new_product") {
      await this.db
        .insert(productMatches)
        .values({ offerId: offer.id, productId, score: confidence, method, status: "auto", reasons })
        .onConflictDoNothing();
      // Fill missing canonical fields from the offer.
      await this.db.execute(sql`
        update products set
          gtin = coalesce(products.gtin, case when not exists (select 1 from products x where x.gtin = ${offer.gtin} and x.merged_into_id is null) then ${offer.gtin}::varchar else null end),
          image_url = coalesce(products.image_url, ${offer.imageUrl}),
          brand_id = coalesce(products.brand_id, ${brandId}),
          description = coalesce(products.description, ${offer.description}),
          -- Prefer a mixed-case title over an ALL CAPS one for display.
          name = case when products.name = upper(products.name) and ${cleanTitle(offer.title)} <> upper(${cleanTitle(offer.title)})
                      then ${cleanTitle(offer.title)} else products.name end,
          updated_at = now()
        where id = ${productId}`);
    }
    this.touchedProducts.add(productId);
    if (previous && previous !== productId) this.touchedProducts.add(previous);
    return { offerId: offer.id, productId, status, method, confidence, createdProduct };
  }

  /**
   * When re-matching an offer that is alone in its current product, keep that
   * product (stable URL, history, favourites) instead of creating a new one.
   */
  private async ownOrNewProduct(offer: OfferRow, attrs: ProductAttributes, brandId: number | null, opts: { withGtin: boolean }): Promise<{ id: number; isNew: boolean }> {
    if (offer.productId) {
      const res = await this.db.execute<{ ok: boolean }>(sql`
        select (p.merged_into_id is null
          and p.size_value is not distinct from ${attrs.sizeValue}::real and p.size_unit is not distinct from ${attrs.sizeUnit}::text
          and coalesce(p.spf, '') = ${attrs.spf ?? ""} and p.is_bundle = ${attrs.isBundle}
          and not exists (select 1 from merchant_offers o where o.product_id = p.id and o.id <> ${offer.id})) as ok
        from products p where p.id = ${offer.productId}`);
      if (res.rows[0]?.ok) return { id: offer.productId, isNew: false };
    }
    return { id: await this.createProduct(offer, attrs, brandId, opts), isNew: true };
  }

  async createProduct(offer: OfferRow, attrs: ProductAttributes, brandId: number | null, opts: { withGtin: boolean }): Promise<number> {
    const name = cleanTitle(offer.title);
    const category = classifyCategory(offer.categoryRaw, name);
    const categoryId = this.categoryIds.get(category.slug) ?? null;
    const base = slugify(name, 80);
    let gtin = opts.withGtin ? offer.gtin : null;
    for (let i = 0; i < 6; i++) {
      const slug = i === 0 ? base : `${base}-${i === 1 ? offer.merchantId : Math.random().toString(36).slice(2, 7)}`;
      try {
        const [row] = await this.db
          .insert(products)
          .values({
            slug,
            name,
            normalizedName: attrs.normalizedTitle,
            coreName: attrs.coreName || attrs.normalizedTitle,
            brandId,
            categoryId,
            gtin,
            manufacturerRef: offer.manufacturerRef,
            sizeValue: attrs.sizeValue,
            sizeUnit: attrs.sizeUnit,
            unitCount: attrs.unitCount,
            packMultiplier: attrs.packMultiplier,
            isBundle: attrs.isBundle,
            spf: attrs.spf,
            shade: attrs.shade,
            imageUrl: offer.imageUrl,
            description: offer.description,
          })
          .returning({ id: products.id });
        return row.id;
      } catch (err) {
        const msg = (err as Error).message + String((err as { cause?: Error }).cause?.message ?? "");
        if (/products_gtin_uq/.test(msg)) gtin = null;
        else if (!/products_slug_uq/.test(msg)) throw err;
      }
    }
    throw new Error(`Impossible de créer un produit pour l'offre ${offer.id}`);
  }

  /** Match every offer that has no product yet (or all when `rematch`). */
  async matchPending(opts: { merchantId?: number; rematch?: boolean; limit?: number; onProgress?: (n: number) => void } = {}) {
    await this.init();
    const where = [
      opts.rematch ? sql`o.match_status not in ('manual')` : sql`o.product_id is null`,
      opts.merchantId ? sql`o.merchant_id = ${opts.merchantId}` : sql`true`,
    ];
    // Offers with barcodes first: they anchor the canonical catalogue.
    const res = await this.db.execute<{ id: number }>(sql`
      select o.id from merchant_offers o
      join merchants m on m.id = o.merchant_id
      where ${sql.join(where, sql` and `)} and o.status <> 'removed'
      order by (o.gtin is null), m.is_own_store desc, o.id
      ${opts.limit ? sql`limit ${opts.limit}` : sql``}`);
    let n = 0;
    const stats = { auto: 0, pending_review: 0, created: 0, skipped: 0 };
    for (const { id } of res.rows) {
      const r = await this.matchOffer(id, { force: opts.rematch });
      if (r) {
        if (r.status === "skipped") stats.skipped++;
        else stats[r.status === "manual" ? "auto" : r.status]++;
        if (r.createdProduct) stats.created++;
      }
      if (++n % 100 === 0) opts.onProgress?.(n);
    }
    return { processed: n, ...stats };
  }
}

function productComparable(p: typeof products.$inferSelect): Comparable {
  return {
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
  };
}

/* ------------------------------------------------------------------ */
/* Aggregates                                                          */
/* ------------------------------------------------------------------ */

/** Recompute denormalised price/offer aggregates of the given products. */
export async function refreshProductAggregates(db: Database, productIds: Iterable<number>) {
  const ids = [...new Set(productIds)].filter(Boolean);
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    const arr = sql`array[${sql.join(chunk.map((id) => sql`${id}`), sql`, `)}]::int[]`;
    await db.execute(sql`
      update products p set
        offer_count = coalesce(s.cnt, 0),
        in_stock_offer_count = coalesce(s.instock, 0),
        min_price_millimes = coalesce(s.min_in_stock, s.min_any),
        max_price_millimes = s.max_any,
        max_discount_percent = s.max_discount,
        price_updated_at = s.last_checked,
        is_active = coalesce(s.cnt, 0) > 0 and p.merged_into_id is null,
        updated_at = now()
      from (select unnest(${arr}) as id) ids
      left join lateral (
        select count(*) as cnt,
               count(*) filter (where o.is_available) as instock,
               min(o.price_millimes) filter (where o.is_available) as min_in_stock,
               min(o.price_millimes) as min_any,
               max(o.price_millimes) as max_any,
               max(o.discount_percent) filter (where o.is_available) as max_discount,
               max(o.last_checked_at) as last_checked
        from merchant_offers o
        where o.product_id = ids.id and o.status = 'active' and o.price_millimes is not null
      ) s on true
      where p.id = ids.id`);
  }
}

export async function refreshTaxonomyCounts(db: Database) {
  await db.execute(sql`
    update brands b set product_count = coalesce(s.n, 0), updated_at = now()
    from brands b2 left join (select brand_id, count(*) n from products where is_active group by brand_id) s on s.brand_id = b2.id
    where b.id = b2.id and b.product_count is distinct from coalesce(s.n, 0)`);
  await db.execute(sql`
    update categories c set product_count = coalesce(s.n, 0), updated_at = now()
    from categories c2 left join (select category_id, count(*) n from products where is_active group by category_id) s on s.category_id = c2.id
    where c.id = c2.id and c.product_count is distinct from coalesce(s.n, 0)`);
}

/* ------------------------------------------------------------------ */
/* Manual review & duplicates                                          */
/* ------------------------------------------------------------------ */

/** Move an offer to a product (manual decision). */
export async function moveOfferToProduct(db: Database, offerId: number, productId: number, reviewerId: number | null) {
  const [offer] = await db.select().from(merchantOffers).where(eq(merchantOffers.id, offerId));
  if (!offer) throw new Error("Offre introuvable");
  const previous = offer.productId;
  await db
    .update(merchantOffers)
    .set({ productId, matchStatus: "manual", matchMethod: "manual", matchConfidence: 1, updatedAt: sql`now()` })
    .where(eq(merchantOffers.id, offerId));
  await db.execute(sql`update price_history set product_id = ${productId} where offer_id = ${offerId}`);
  await db
    .update(productMatches)
    .set({ status: "approved", reviewedBy: reviewerId, reviewedAt: sql`now()` })
    .where(and(eq(productMatches.offerId, offerId), eq(productMatches.productId, productId)));
  await db
    .update(productMatches)
    .set({ status: "rejected", reviewedBy: reviewerId, reviewedAt: sql`now()` })
    .where(and(eq(productMatches.offerId, offerId), ne(productMatches.productId, productId), eq(productMatches.status, "pending")));
  const touched = [productId];
  if (previous && previous !== productId) {
    touched.push(previous);
    await retireIfEmpty(db, previous, productId);
  }
  await refreshProductAggregates(db, touched);
}

async function retireIfEmpty(db: Database, productId: number, into: number) {
  const res = await db.execute<{ n: number }>(sql`select count(*)::int as n from merchant_offers where product_id = ${productId}`);
  if ((res.rows[0]?.n ?? 0) === 0) await mergeProducts(db, productId, into, null);
}

/** Merge a duplicate canonical product into another. */
export async function mergeProducts(db: Database, sourceId: number, targetId: number, reviewerId: number | null) {
  if (sourceId === targetId) throw new Error("Produits identiques");
  await db.transaction(async (tx) => {
    await tx.execute(sql`update merchant_offers set product_id = ${targetId}, match_status = 'manual', match_method = 'manual', updated_at = now() where product_id = ${sourceId}`);
    await tx.execute(sql`update price_history set product_id = ${targetId} where product_id = ${sourceId}`);
    await tx.execute(sql`insert into favorites (user_id, product_id, created_at) select user_id, ${targetId}, created_at from favorites where product_id = ${sourceId} on conflict do nothing`);
    await tx.execute(sql`delete from favorites where product_id = ${sourceId}`);
    await tx.execute(sql`
      insert into price_alerts (user_id, product_id, target_price_millimes, is_active, created_at, updated_at)
      select user_id, ${targetId}, target_price_millimes, is_active, created_at, now() from price_alerts where product_id = ${sourceId}
      on conflict (user_id, product_id) do nothing`);
    await tx.execute(sql`delete from price_alerts where product_id = ${sourceId}`);
    await tx.execute(sql`update product_matches set status = 'rejected', reviewed_by = ${reviewerId}, reviewed_at = now() where product_id = ${sourceId} and status = 'pending'`);
    // Pricing data follows the product: supplier links, negotiated terms (the target's own terms win), price log.
    await tx.execute(sql`update supplier_items set product_id = ${targetId}, updated_at = now() where product_id = ${sourceId}`);
    await tx.execute(sql`update supplier_items set candidate_product_id = ${targetId}, updated_at = now() where candidate_product_id = ${sourceId}`);
    await tx.execute(sql`
      insert into purchase_terms (product_id, price_ttc_millimes, discount_percent, promo_buy_qty, promo_free_qty, min_margin_percent, note, updated_by, updated_at)
      select ${targetId}, price_ttc_millimes, discount_percent, promo_buy_qty, promo_free_qty, min_margin_percent, note, updated_by, updated_at
      from purchase_terms where product_id = ${sourceId}
      on conflict (product_id) do nothing`);
    await tx.execute(sql`delete from purchase_terms where product_id = ${sourceId}`);
    // Range: the target keeps its own; otherwise it takes the source's.
    await tx.execute(sql`
      insert into product_line_members (product_id, line_id, manual, updated_at)
      select ${targetId}, line_id, manual, now() from product_line_members where product_id = ${sourceId}
      on conflict (product_id) do nothing`);
    await tx.execute(sql`delete from product_line_members where product_id = ${sourceId}`);
    await tx.execute(sql`update own_price_changes set product_id = ${targetId} where product_id = ${sourceId}`);
    await tx.execute(sql`delete from own_duplicate_candidates where own_product_id = ${sourceId} or other_product_id = ${sourceId}`);
    const [src] = await tx.select({ gtin: products.gtin }).from(products).where(eq(products.id, sourceId));
    await tx.execute(sql`update products set merged_into_id = ${targetId}, is_active = false, gtin = null, updated_at = now() where id = ${sourceId}`);
    if (src?.gtin) await tx.execute(sql`update products set gtin = coalesce(gtin, ${src.gtin}) where id = ${targetId}`);
  });
  await refreshProductAggregates(db, [sourceId, targetId]);
}

export async function rejectCandidate(db: Database, matchId: number, reviewerId: number | null) {
  const [m] = await db
    .update(productMatches)
    .set({ status: "rejected", reviewedBy: reviewerId, reviewedAt: sql`now()` })
    .where(eq(productMatches.id, matchId))
    .returning();
  if (m) {
    await db.execute(sql`
      update merchant_offers set match_status = 'auto', updated_at = now()
      where id = ${m.offerId} and match_status = 'pending_review'
        and not exists (select 1 from product_matches pm where pm.offer_id = ${m.offerId} and pm.status = 'pending')`);
  }
}

export async function approveCandidate(db: Database, matchId: number, reviewerId: number | null) {
  const [m] = await db.select().from(productMatches).where(eq(productMatches.id, matchId));
  if (!m) throw new Error("Correspondance introuvable");
  await moveOfferToProduct(db, m.offerId, m.productId, reviewerId);
}

/** Detach an offer into its own new canonical product. */
export async function detachOffer(db: Database, offerId: number) {
  const matcher = new Matcher(db);
  await matcher.init();
  const [offer] = await db.select().from(merchantOffers).where(eq(merchantOffers.id, offerId));
  if (!offer) throw new Error("Offre introuvable");
  const previous = offer.productId;
  await db.update(merchantOffers).set({ productId: null, matchStatus: "unmatched" }).where(eq(merchantOffers.id, offerId));
  // Create a fresh product, bypassing candidates.
  const attrs = deriveAttributes(offer.title, offer.brandRaw);
  const id = await matcher.createProduct(offer, attrs, offer.brandId, { withGtin: false });
  await db
    .update(merchantOffers)
    .set({ productId: id, matchStatus: "manual", matchMethod: "manual", matchConfidence: 1 })
    .where(eq(merchantOffers.id, offerId));
  await db.execute(sql`update price_history set product_id = ${id} where offer_id = ${offerId}`);
  await refreshProductAggregates(db, [id, ...(previous ? [previous] : [])]);
  return id;
}
