import { createHash } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import type { Database } from "../db/client";
import { merchantOffers, priceHistory } from "../db/schema";
import { deriveAttributes } from "../matching/attributes";
import { discountPercent } from "../money";
import { normalizeText } from "../text/normalize";
import type { ScrapedOffer } from "./types";

export interface PersistResult {
  offerId: number;
  isNew: boolean;
  priceChanged: boolean;
  titleChanged: boolean;
  productId: number | null;
}

function hashOffer(o: ScrapedOffer): string {
  return createHash("sha256")
    .update(JSON.stringify([o.title, o.brand, o.gtin, o.sku, o.priceMillimes, o.originalPriceMillimes, o.availability, o.imageUrl, o.category, o.variants]))
    .digest("hex");
}

/** Insert or update a merchant offer and record price history on change. */
export async function persistOffer(db: Database, merchantId: number, o: ScrapedOffer): Promise<PersistResult> {
  const attrs = deriveAttributes(o.title, o.brand);
  const isAvailable = o.availability === "in_stock" || (o.availability === "unknown" && o.priceMillimes !== null);
  const now = new Date();
  const values = {
    merchantId,
    externalId: o.externalId ?? null,
    url: o.url,
    title: o.title,
    normalizedTitle: normalizeText(o.title),
    brandRaw: o.brand ?? null,
    categoryRaw: o.category ?? null,
    gtin: o.gtin ?? null,
    sku: o.sku ?? null,
    manufacturerRef: o.manufacturerRef ?? null,
    imageUrl: o.imageUrl ?? null,
    description: o.description ?? null,
    priceMillimes: o.priceMillimes,
    originalPriceMillimes: o.originalPriceMillimes ?? null,
    discountPercent: discountPercent(o.priceMillimes, o.originalPriceMillimes ?? null),
    availability: o.availability,
    isAvailable: isAvailable && o.priceMillimes !== null,
    stockQuantity: o.stockQuantity ?? null,
    sizeValue: attrs.sizeValue,
    sizeUnit: attrs.sizeUnit,
    unitCount: attrs.unitCount,
    packMultiplier: attrs.packMultiplier,
    isBundle: attrs.isBundle,
    spf: attrs.spf,
    shade: attrs.shade,
    variants: o.variants ?? [],
    shippingFeeMillimes: o.shippingFeeMillimes ?? null,
    contentHash: hashOffer(o),
    status: "active" as const,
    failCount: 0,
    lastError: null,
    lastSeenAt: now,
    lastCheckedAt: now,
  };

  // Identify the offer by external id first (survives URL/slug changes), then by URL.
  let existing = o.externalId
    ? (await db.select().from(merchantOffers).where(and(eq(merchantOffers.merchantId, merchantId), eq(merchantOffers.externalId, o.externalId))))[0]
    : undefined;
  if (!existing) {
    existing = (await db.select().from(merchantOffers).where(and(eq(merchantOffers.merchantId, merchantId), eq(merchantOffers.url, o.url))))[0];
  }

  if (!existing) {
    const [row] = await db
      .insert(merchantOffers)
      .values({ ...values, firstSeenAt: now, lastChangedAt: now })
      .onConflictDoUpdate({ target: [merchantOffers.merchantId, merchantOffers.url], set: { ...values, updatedAt: now } })
      .returning({ id: merchantOffers.id, productId: merchantOffers.productId });
    await db.insert(priceHistory).values({
      offerId: row.id,
      productId: row.productId,
      merchantId,
      priceMillimes: values.priceMillimes,
      originalPriceMillimes: values.originalPriceMillimes,
      isAvailable: values.isAvailable,
      recordedAt: now,
    });
    return { offerId: row.id, isNew: true, priceChanged: true, titleChanged: true, productId: row.productId };
  }

  const priceChanged =
    existing.priceMillimes !== values.priceMillimes ||
    existing.originalPriceMillimes !== values.originalPriceMillimes ||
    existing.isAvailable !== values.isAvailable;
  const titleChanged = existing.normalizedTitle !== values.normalizedTitle || existing.gtin !== values.gtin;

  // If another row already owns this URL (rare: external id moved), keep the URL of the existing row.
  const urlTaken =
    existing.url !== o.url &&
    (await db.select({ id: merchantOffers.id }).from(merchantOffers).where(and(eq(merchantOffers.merchantId, merchantId), eq(merchantOffers.url, o.url))))
      .length > 0;

  await db
    .update(merchantOffers)
    .set({
      ...values,
      url: urlTaken ? existing.url : values.url,
      lastChangedAt: priceChanged ? now : existing.lastChangedAt,
      // A changed title/barcode invalidates an automatic match.
      ...(titleChanged && existing.matchStatus !== "manual" ? { matchStatus: "unmatched" as const } : {}),
      updatedAt: now,
    })
    .where(eq(merchantOffers.id, existing.id));

  if (priceChanged) {
    await db.insert(priceHistory).values({
      offerId: existing.id,
      productId: existing.productId,
      merchantId,
      priceMillimes: values.priceMillimes,
      originalPriceMillimes: values.originalPriceMillimes,
      isAvailable: values.isAvailable,
      recordedAt: now,
    });
  }
  return { offerId: existing.id, isNew: false, priceChanged, titleChanged, productId: existing.productId };
}

/** Mark an offer as removed after a 404/410. */
export async function markOfferGone(db: Database, merchantId: number, url: string, reason: string) {
  const rows = await db
    .update(merchantOffers)
    .set({ status: "removed", isAvailable: false, availability: "out_of_stock", lastError: reason, lastCheckedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(merchantOffers.merchantId, merchantId), eq(merchantOffers.url, url)))
    .returning({ id: merchantOffers.id, productId: merchantOffers.productId, price: merchantOffers.priceMillimes });
  for (const r of rows) {
    await db.insert(priceHistory).values({ offerId: r.id, productId: r.productId, merchantId, priceMillimes: r.price, isAvailable: false });
  }
  return rows.map((r) => r.productId).filter((x): x is number => x !== null);
}

export async function markOfferFailed(db: Database, merchantId: number, url: string, error: string) {
  await db.execute(sql`
    update merchant_offers set fail_count = fail_count + 1, last_error = ${error.slice(0, 500)},
      status = case when fail_count + 1 >= 3 then 'error'::offer_status else status end, updated_at = now()
    where merchant_id = ${merchantId} and url = ${url}`);
}
