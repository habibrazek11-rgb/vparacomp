import { sql } from "drizzle-orm";
import {
  bigserial,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  real,
  serial,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/pg-core";

/* ------------------------------------------------------------------ */
/* Enums                                                               */
/* ------------------------------------------------------------------ */

export const userRole = pgEnum("user_role", ["admin", "analyst", "user"]);
export const availability = pgEnum("availability", ["in_stock", "out_of_stock", "preorder", "unknown"]);
export const offerStatus = pgEnum("offer_status", ["active", "missing", "removed", "error"]);
export const matchStatus = pgEnum("match_status", ["unmatched", "auto", "manual", "pending_review", "rejected"]);
export const matchMethod = pgEnum("match_method", ["gtin", "reference", "fuzzy", "manual", "new_product"]);
export const candidateStatus = pgEnum("candidate_status", ["pending", "approved", "rejected", "auto"]);
export const jobType = pgEnum("job_type", ["full", "prices", "retry_failed", "match"]);
export const jobStatus = pgEnum("job_status", ["queued", "running", "paused", "cancelled", "completed", "failed"]);
export const jobItemStatus = pgEnum("job_item_status", ["pending", "processing", "done", "failed", "skipped"]);
export const logLevel = pgEnum("log_level", ["debug", "info", "warn", "error"]);
export const connectionStatus = pgEnum("connection_status", ["unknown", "ok", "degraded", "blocked", "error"]);

const timestamps = {
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
};

/* ------------------------------------------------------------------ */
/* Merchants                                                           */
/* ------------------------------------------------------------------ */

export const merchants = pgTable(
  "merchants",
  {
    id: serial("id").primaryKey(),
    slug: varchar("slug", { length: 64 }).notNull(),
    name: varchar("name", { length: 120 }).notNull(),
    baseUrl: text("base_url").notNull(),
    /** Hostnames the scraper may contact for this merchant (SSRF allow-list). */
    allowedHosts: text("allowed_hosts").array().notNull().default(sql`'{}'::text[]`),
    platform: varchar("platform", { length: 40 }).notNull(),
    adapterKey: varchar("adapter_key", { length: 64 }).notNull(),
    logoUrl: text("logo_url"),
    isActive: boolean("is_active").notNull().default(true),
    /** True for the merchant monitored by the private dashboard (VeraPara). */
    isOwnStore: boolean("is_own_store").notNull().default(false),
    /** Verified flat shipping fee. NULL = not verified. */
    shippingFeeMillimes: integer("shipping_fee_millimes"),
    freeShippingThresholdMillimes: integer("free_shipping_threshold_millimes"),
    shippingVerifiedAt: timestamp("shipping_verified_at", { withTimezone: true }),
    shippingSource: text("shipping_source"),
    syncFrequencyMinutes: integer("sync_frequency_minutes").notNull().default(1440),
    priceSyncFrequencyMinutes: integer("price_sync_frequency_minutes").notNull().default(360),
    requestDelayMs: integer("request_delay_ms").notNull().default(1500),
    maxConcurrency: integer("max_concurrency").notNull().default(2),
    connectionStatus: connectionStatus("connection_status").notNull().default("unknown"),
    connectionMessage: text("connection_message"),
    lastSyncAt: timestamp("last_sync_at", { withTimezone: true }),
    lastPriceSyncAt: timestamp("last_price_sync_at", { withTimezone: true }),
    lastSyncDurationMs: integer("last_sync_duration_ms"),
    notes: text("notes"),
    ...timestamps,
  },
  (t) => [uniqueIndex("merchants_slug_uq").on(t.slug)],
);

/* ------------------------------------------------------------------ */
/* Taxonomy                                                            */
/* ------------------------------------------------------------------ */

export const brands = pgTable(
  "brands",
  {
    id: serial("id").primaryKey(),
    name: varchar("name", { length: 160 }).notNull(),
    normalizedName: varchar("normalized_name", { length: 160 }).notNull(),
    slug: varchar("slug", { length: 160 }).notNull(),
    aliases: text("aliases").array().notNull().default(sql`'{}'::text[]`),
    productCount: integer("product_count").notNull().default(0),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("brands_normalized_uq").on(t.normalizedName),
    uniqueIndex("brands_slug_uq").on(t.slug),
    index("brands_name_trgm").using("gin", sql`${t.normalizedName} gin_trgm_ops`),
  ],
);

export const categories = pgTable(
  "categories",
  {
    id: serial("id").primaryKey(),
    name: varchar("name", { length: 160 }).notNull(),
    normalizedName: varchar("normalized_name", { length: 160 }).notNull(),
    slug: varchar("slug", { length: 160 }).notNull(),
    parentId: integer("parent_id"),
    productCount: integer("product_count").notNull().default(0),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("categories_slug_uq").on(t.slug),
    uniqueIndex("categories_normalized_uq").on(t.normalizedName),
    index("categories_parent_idx").on(t.parentId),
  ],
);

/* ------------------------------------------------------------------ */
/* Canonical products                                                  */
/* ------------------------------------------------------------------ */

export const products = pgTable(
  "products",
  {
    id: serial("id").primaryKey(),
    slug: varchar("slug", { length: 200 }).notNull(),
    name: text("name").notNull(),
    normalizedName: text("normalized_name").notNull(),
    /** Name without brand/size noise, used by pg_trgm. */
    coreName: text("core_name").notNull(),
    brandId: integer("brand_id").references(() => brands.id, { onDelete: "set null" }),
    categoryId: integer("category_id").references(() => categories.id, { onDelete: "set null" }),
    gtin: varchar("gtin", { length: 14 }),
    manufacturerRef: varchar("manufacturer_ref", { length: 80 }),
    sizeValue: real("size_value"),
    sizeUnit: varchar("size_unit", { length: 8 }),
    unitCount: integer("unit_count"),
    packMultiplier: integer("pack_multiplier").notNull().default(1),
    isBundle: boolean("is_bundle").notNull().default(false),
    spf: varchar("spf", { length: 8 }),
    shade: varchar("shade", { length: 60 }),
    imageUrl: text("image_url"),
    description: text("description"),
    isActive: boolean("is_active").notNull().default(true),
    /** Set when this product was merged into another (duplicate management). */
    mergedIntoId: integer("merged_into_id"),
    /* Denormalised aggregates, refreshed after each sync. */
    offerCount: integer("offer_count").notNull().default(0),
    inStockOfferCount: integer("in_stock_offer_count").notNull().default(0),
    minPriceMillimes: integer("min_price_millimes"),
    maxPriceMillimes: integer("max_price_millimes"),
    maxDiscountPercent: real("max_discount_percent"),
    priceUpdatedAt: timestamp("price_updated_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("products_slug_uq").on(t.slug),
    uniqueIndex("products_gtin_uq").on(t.gtin).where(sql`${t.gtin} is not null and ${t.mergedIntoId} is null`),
    index("products_brand_idx").on(t.brandId),
    index("products_category_idx").on(t.categoryId),
    index("products_min_price_idx").on(t.minPriceMillimes),
    index("products_discount_idx").on(t.maxDiscountPercent),
    index("products_price_updated_idx").on(t.priceUpdatedAt),
    index("products_active_idx").on(t.isActive, t.inStockOfferCount),
    index("products_name_trgm").using("gin", sql`${t.normalizedName} gin_trgm_ops`),
    index("products_core_trgm").using("gin", sql`${t.coreName} gin_trgm_ops`),
    index("products_mref_idx").on(t.manufacturerRef),
  ],
);

export const productVariants = pgTable(
  "product_variants",
  {
    id: serial("id").primaryKey(),
    productId: integer("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    label: varchar("label", { length: 160 }).notNull(),
    gtin: varchar("gtin", { length: 14 }),
    sizeValue: real("size_value"),
    sizeUnit: varchar("size_unit", { length: 8 }),
    shade: varchar("shade", { length: 60 }),
    attributes: jsonb("attributes").$type<Record<string, string>>().notNull().default({}),
    ...timestamps,
  },
  (t) => [
    index("product_variants_product_idx").on(t.productId),
    uniqueIndex("product_variants_label_uq").on(t.productId, t.label),
    index("product_variants_gtin_idx").on(t.gtin),
  ],
);

/* ------------------------------------------------------------------ */
/* Merchant offers                                                     */
/* ------------------------------------------------------------------ */

export type ScrapedVariant = {
  label: string;
  attributes?: Record<string, string>;
  priceMillimes?: number | null;
  available?: boolean | null;
  sku?: string | null;
  gtin?: string | null;
};

export const merchantOffers = pgTable(
  "merchant_offers",
  {
    id: serial("id").primaryKey(),
    merchantId: integer("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    productId: integer("product_id").references(() => products.id, { onDelete: "set null" }),
    variantId: integer("variant_id").references(() => productVariants.id, { onDelete: "set null" }),
    externalId: varchar("external_id", { length: 512 }),
    url: text("url").notNull(),
    title: text("title").notNull(),
    normalizedTitle: text("normalized_title").notNull(),
    brandRaw: varchar("brand_raw", { length: 160 }),
    brandId: integer("brand_id").references(() => brands.id, { onDelete: "set null" }),
    categoryRaw: text("category_raw"),
    gtin: varchar("gtin", { length: 14 }),
    sku: varchar("sku", { length: 255 }),
    manufacturerRef: varchar("manufacturer_ref", { length: 80 }),
    imageUrl: text("image_url"),
    description: text("description"),
    priceMillimes: integer("price_millimes"),
    originalPriceMillimes: integer("original_price_millimes"),
    discountPercent: real("discount_percent"),
    availability: availability("availability").notNull().default("unknown"),
    isAvailable: boolean("is_available").notNull().default(false),
    stockQuantity: integer("stock_quantity"),
    sizeValue: real("size_value"),
    sizeUnit: varchar("size_unit", { length: 8 }),
    unitCount: integer("unit_count"),
    packMultiplier: integer("pack_multiplier").notNull().default(1),
    isBundle: boolean("is_bundle").notNull().default(false),
    spf: varchar("spf", { length: 8 }),
    shade: varchar("shade", { length: 60 }),
    variants: jsonb("variants").$type<ScrapedVariant[]>().notNull().default([]),
    shippingFeeMillimes: integer("shipping_fee_millimes"),
    status: offerStatus("status").notNull().default("active"),
    failCount: integer("fail_count").notNull().default(0),
    lastError: text("last_error"),
    contentHash: varchar("content_hash", { length: 64 }),
    matchStatus: matchStatus("match_status").notNull().default("unmatched"),
    matchMethod: matchMethod("match_method"),
    matchConfidence: real("match_confidence"),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
    /** Last successful collection of the price. */
    lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
    /** Last time the price or availability changed. */
    lastChangedAt: timestamp("last_changed_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("offers_merchant_url_uq").on(t.merchantId, t.url),
    uniqueIndex("offers_merchant_external_uq").on(t.merchantId, t.externalId).where(sql`${t.externalId} is not null`),
    index("offers_product_idx").on(t.productId),
    index("offers_merchant_idx").on(t.merchantId, t.status),
    index("offers_gtin_idx").on(t.gtin),
    index("offers_price_idx").on(t.priceMillimes),
    index("offers_available_idx").on(t.isAvailable),
    index("offers_match_status_idx").on(t.matchStatus),
    index("offers_brand_idx").on(t.brandId),
    index("offers_checked_idx").on(t.lastCheckedAt),
    index("offers_title_trgm").using("gin", sql`${t.normalizedTitle} gin_trgm_ops`),
    check("offers_price_positive", sql`${t.priceMillimes} is null or ${t.priceMillimes} >= 0`),
  ],
);

export const priceHistory = pgTable(
  "price_history",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    offerId: integer("offer_id")
      .notNull()
      .references(() => merchantOffers.id, { onDelete: "cascade" }),
    productId: integer("product_id"),
    merchantId: integer("merchant_id").notNull(),
    priceMillimes: integer("price_millimes"),
    originalPriceMillimes: integer("original_price_millimes"),
    isAvailable: boolean("is_available").notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("price_history_offer_idx").on(t.offerId, t.recordedAt),
    index("price_history_product_idx").on(t.productId, t.recordedAt),
    index("price_history_recorded_idx").on(t.recordedAt),
  ],
);

/* ------------------------------------------------------------------ */
/* Matching                                                            */
/* ------------------------------------------------------------------ */

export const productMatches = pgTable(
  "product_matches",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    offerId: integer("offer_id")
      .notNull()
      .references(() => merchantOffers.id, { onDelete: "cascade" }),
    productId: integer("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    score: real("score").notNull(),
    method: matchMethod("method").notNull(),
    status: candidateStatus("status").notNull().default("pending"),
    reasons: jsonb("reasons").$type<string[]>().notNull().default([]),
    reviewedBy: integer("reviewed_by"),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("product_matches_pair_uq").on(t.offerId, t.productId),
    index("product_matches_status_idx").on(t.status, t.score),
    index("product_matches_product_idx").on(t.productId),
  ],
);

/* ------------------------------------------------------------------ */
/* Scraping jobs                                                       */
/* ------------------------------------------------------------------ */

export type JobOptions = {
  limit?: number;
  dryRun?: boolean;
  urls?: string[];
  /** Case-insensitive regular expression applied to discovered URLs (targeted syncs). */
  urlPattern?: string;
  skipMatching?: boolean;
};

export const scrapingJobs = pgTable(
  "scraping_jobs",
  {
    id: serial("id").primaryKey(),
    merchantId: integer("merchant_id").references(() => merchants.id, { onDelete: "cascade" }),
    type: jobType("type").notNull(),
    status: jobStatus("status").notNull().default("queued"),
    /** Phase inside the job: discovery → extraction → finalize. */
    phase: varchar("phase", { length: 24 }).notNull().default("pending"),
    options: jsonb("options").$type<JobOptions>().notNull().default({}),
    triggeredBy: varchar("triggered_by", { length: 60 }).notNull().default("system"),
    discoveredCount: integer("discovered_count").notNull().default(0),
    processedCount: integer("processed_count").notNull().default(0),
    succeededCount: integer("succeeded_count").notNull().default(0),
    failedCount: integer("failed_count").notNull().default(0),
    skippedCount: integer("skipped_count").notNull().default(0),
    newOffersCount: integer("new_offers_count").notNull().default(0),
    priceChangesCount: integer("price_changes_count").notNull().default(0),
    missingCount: integer("missing_count").notNull().default(0),
    workerId: varchar("worker_id", { length: 80 }),
    heartbeatAt: timestamp("heartbeat_at", { withTimezone: true }),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    durationMs: integer("duration_ms"),
    error: text("error"),
    ...timestamps,
  },
  (t) => [
    index("scraping_jobs_status_idx").on(t.status, t.createdAt),
    index("scraping_jobs_merchant_idx").on(t.merchantId, t.createdAt),
  ],
);

/** Work queue of a job; enables resuming interrupted jobs. */
export const scrapingJobItems = pgTable(
  "scraping_job_items",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    jobId: integer("job_id")
      .notNull()
      .references(() => scrapingJobs.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    externalId: varchar("external_id", { length: 512 }),
    /** Data already obtained during discovery (API/feed based adapters). */
    payload: jsonb("payload"),
    status: jobItemStatus("status").notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    error: text("error"),
    processedAt: timestamp("processed_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("job_items_job_url_uq").on(t.jobId, t.url),
    index("job_items_status_idx").on(t.jobId, t.status),
  ],
);

export const scrapingLogs = pgTable(
  "scraping_logs",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    jobId: integer("job_id").references(() => scrapingJobs.id, { onDelete: "cascade" }),
    merchantId: integer("merchant_id").references(() => merchants.id, { onDelete: "cascade" }),
    level: logLevel("level").notNull().default("info"),
    message: text("message").notNull(),
    url: text("url"),
    context: jsonb("context").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("scraping_logs_job_idx").on(t.jobId, t.createdAt),
    index("scraping_logs_merchant_idx").on(t.merchantId, t.createdAt),
    index("scraping_logs_level_idx").on(t.level, t.createdAt),
  ],
);

/* ------------------------------------------------------------------ */
/* Users                                                               */
/* ------------------------------------------------------------------ */

export const users = pgTable(
  "users",
  {
    id: serial("id").primaryKey(),
    email: varchar("email", { length: 254 }).notNull(),
    name: varchar("name", { length: 120 }),
    passwordHash: text("password_hash").notNull(),
    role: userRole("role").notNull().default("user"),
    /** Incrementing this revokes every issued session. */
    sessionVersion: integer("session_version").notNull().default(1),
    isActive: boolean("is_active").notNull().default(true),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [uniqueIndex("users_email_uq").on(sql`lower(${t.email})`)],
);

export const favorites = pgTable(
  "favorites",
  {
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    productId: integer("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.productId] }), index("favorites_product_idx").on(t.productId)],
);

export const priceAlerts = pgTable(
  "price_alerts",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    productId: integer("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    targetPriceMillimes: integer("target_price_millimes").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    triggeredAt: timestamp("triggered_at", { withTimezone: true }),
    triggeredPriceMillimes: integer("triggered_price_millimes"),
    triggeredMerchantId: integer("triggered_merchant_id"),
    seenAt: timestamp("seen_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("price_alerts_user_product_uq").on(t.userId, t.productId),
    index("price_alerts_active_idx").on(t.isActive, t.productId),
    check("price_alerts_target_positive", sql`${t.targetPriceMillimes} > 0`),
  ],
);

/* ------------------------------------------------------------------ */
/* Settings & infrastructure                                           */
/* ------------------------------------------------------------------ */

export const settings = pgTable("settings", {
  key: varchar("key", { length: 80 }).primaryKey(),
  value: jsonb("value").notNull(),
  description: text("description"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Fixed-window rate limiter shared across application instances. */
export const rateLimits = pgTable("rate_limits", {
  key: varchar("key", { length: 200 }).primaryKey(),
  count: integer("count").notNull().default(0),
  windowStart: timestamp("window_start", { withTimezone: true }).notNull().defaultNow(),
});

/* ------------------------------------------------------------------ */
/* Suppliers (private wholesale prices: never shown on the public site) */
/* ------------------------------------------------------------------ */

/**
 * Wholesale suppliers VeraPara buys from (B2B portals reached with the
 * store's own account). Kept apart from `merchants` on purpose: no public
 * query reads these tables, so purchase prices cannot leak to the site.
 */
export const suppliers = pgTable(
  "suppliers",
  {
    id: serial("id").primaryKey(),
    slug: varchar("slug", { length: 64 }).notNull(),
    name: varchar("name", { length: 120 }).notNull(),
    baseUrl: text("base_url").notNull(),
    adapterKey: varchar("adapter_key", { length: 64 }).notNull(),
    isActive: boolean("is_active").notNull().default(true),
    syncFrequencyMinutes: integer("sync_frequency_minutes").notNull().default(1440),
    /** Set by the admin "sync now" button; the worker picks it up. */
    syncRequestedAt: timestamp("sync_requested_at", { withTimezone: true }),
    /** Claimed by a worker while a sync runs (stale after 30 min). */
    syncStartedAt: timestamp("sync_started_at", { withTimezone: true }),
    lastSyncAt: timestamp("last_sync_at", { withTimezone: true }),
    lastSyncStatus: connectionStatus("last_sync_status").notNull().default("unknown"),
    lastSyncMessage: text("last_sync_message"),
    lastSyncDurationMs: integer("last_sync_duration_ms"),
    itemCount: integer("item_count").notNull().default(0),
    ...timestamps,
  },
  (t) => [uniqueIndex("suppliers_slug_uq").on(t.slug)],
);

export const supplierItems = pgTable(
  "supplier_items",
  {
    id: serial("id").primaryKey(),
    supplierId: integer("supplier_id")
      .notNull()
      .references(() => suppliers.id, { onDelete: "cascade" }),
    externalId: varchar("external_id", { length: 128 }).notNull(),
    code: varchar("code", { length: 64 }),
    title: text("title").notNull(),
    normalizedTitle: text("normalized_title").notNull(),
    brandId: integer("brand_id").references(() => brands.id, { onDelete: "set null" }),
    gtin: varchar("gtin", { length: 14 }),
    imageUrl: text("image_url"),
    /** Unit purchase price excluding VAT. */
    priceHtMillimes: integer("price_ht_millimes"),
    vatPercent: real("vat_percent"),
    /** Unit purchase price including VAT. */
    priceTtcMillimes: integer("price_ttc_millimes"),
    /** Free-goods offer "buy N get M free" (e.g. 6+1). */
    promoBuyQty: integer("promo_buy_qty"),
    promoFreeQty: integer("promo_free_qty"),
    /** Real unit cost incl. VAT once the free units are counted: TTC × N / (N + M). */
    effectiveCostMillimes: integer("effective_cost_millimes"),
    availability: availability("availability").notNull().default("unknown"),
    stockLimited: boolean("stock_limited").notNull().default(false),
    status: offerStatus("status").notNull().default("active"),
    productId: integer("product_id").references(() => products.id, { onDelete: "set null" }),
    matchStatus: matchStatus("match_status").notNull().default("unmatched"),
    matchMethod: matchMethod("match_method"),
    matchConfidence: real("match_confidence"),
    /** Best candidate awaiting review (not yet assigned). */
    candidateProductId: integer("candidate_product_id").references(() => products.id, { onDelete: "set null" }),
    matchReasons: jsonb("match_reasons").$type<string[]>().notNull().default([]),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
    lastChangedAt: timestamp("last_changed_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("supplier_items_ext_uq").on(t.supplierId, t.externalId),
    index("supplier_items_product_idx").on(t.productId),
    index("supplier_items_match_idx").on(t.supplierId, t.matchStatus),
    index("supplier_items_title_trgm").using("gin", sql`${t.normalizedTitle} gin_trgm_ops`),
  ],
);

export const supplierPriceHistory = pgTable(
  "supplier_price_history",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    itemId: integer("item_id")
      .notNull()
      .references(() => supplierItems.id, { onDelete: "cascade" }),
    priceHtMillimes: integer("price_ht_millimes"),
    priceTtcMillimes: integer("price_ttc_millimes"),
    promoBuyQty: integer("promo_buy_qty"),
    promoFreeQty: integer("promo_free_qty"),
    isAvailable: boolean("is_available").notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("supplier_price_history_item_idx").on(t.itemId, t.recordedAt)],
);

/* ------------------------------------------------------------------ */
/* Prices applied to the VeraPara shop from /admin/tarifs              */
/* ------------------------------------------------------------------ */

/** One row per price written to the shop database (VERAPARA_DATABASE_URL). */
export const ownPriceChanges = pgTable(
  "own_price_changes",
  {
    id: serial("id").primaryKey(),
    productId: integer("product_id").references(() => products.id, { onDelete: "set null" }),
    offerId: integer("offer_id").references(() => merchantOffers.id, { onDelete: "set null" }),
    /** "Product".id in the shop database. */
    shopProductId: varchar("shop_product_id", { length: 191 }).notNull(),
    productName: text("product_name").notNull(),
    oldPriceMillimes: integer("old_price_millimes").notNull(),
    newPriceMillimes: integer("new_price_millimes").notNull(),
    /** Context at the time of the change, for the log. */
    costMillimes: integer("cost_millimes"),
    marketMinMillimes: integer("market_min_millimes"),
    /** suggestion | manual | revert */
    source: varchar("source", { length: 16 }).notNull(),
    /** applied | reverted */
    status: varchar("status", { length: 16 }).notNull().default("applied"),
    revertsId: integer("reverts_id"),
    userId: integer("user_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    revertedAt: timestamp("reverted_at", { withTimezone: true }),
  },
  (t) => [index("own_price_changes_created_idx").on(t.createdAt), index("own_price_changes_product_idx").on(t.productId, t.createdAt)],
);

/**
 * Purchase conditions negotiated for one product (price TTC, discount, free
 * goods, minimum margin). Each field overrides the supplier catalogue's value;
 * null keeps it. Supplier syncs never touch this table.
 */
export const purchaseTerms = pgTable("purchase_terms", {
  productId: integer("product_id")
    .primaryKey()
    .references(() => products.id, { onDelete: "cascade" }),
  priceTtcMillimes: integer("price_ttc_millimes"),
  discountPercent: real("discount_percent"),
  promoBuyQty: integer("promo_buy_qty"),
  promoFreeQty: integer("promo_free_qty"),
  minMarginPercent: real("min_margin_percent"),
  note: text("note"),
  updatedBy: integer("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * A VeraPara product and another product that look like the same item listed
 * twice (one only VeraPara sells, one the competitors sell). Pending pairs are
 * shown on /admin/tarifs; rejected pairs are never proposed again.
 */
export const ownDuplicateCandidates = pgTable(
  "own_duplicate_candidates",
  {
    id: serial("id").primaryKey(),
    ownProductId: integer("own_product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    otherProductId: integer("other_product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    score: real("score").notNull(),
    reasons: jsonb("reasons").$type<string[]>().notNull().default([]),
    /** pending | rejected */
    status: varchar("status", { length: 16 }).notNull().default("pending"),
    reviewedBy: integer("reviewed_by").references(() => users.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [uniqueIndex("own_dup_pair_uq").on(t.ownProductId, t.otherProductId), index("own_dup_status_idx").on(t.status)],
);

/**
 * A product range inside a brand ("SVR Topialyse", "SVR Sun Secure"). Purchase
 * conditions are often negotiated per range: see lineTerms. `keywords` are
 * normalized word sequences that put a VeraPara product in the range when its
 * title contains one of them.
 */
export const productLines = pgTable(
  "product_lines",
  {
    id: serial("id").primaryKey(),
    brandId: integer("brand_id")
      .notNull()
      .references(() => brands.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 120 }).notNull(),
    keywords: text("keywords").array().notNull().default(sql`'{}'::text[]`),
    /** Target margin (share of the selling price) for the range's products; null = the brand's. */
    marginPercent: real("margin_percent"),
    ...timestamps,
  },
  (t) => [uniqueIndex("product_lines_brand_name_uq").on(t.brandId, t.name)],
);

/** Target margin for a whole brand; null or no row = the default (setting pricing.min_margin_percent). */
export const brandPricing = pgTable("brand_pricing", {
  brandId: integer("brand_id")
    .primaryKey()
    .references(() => brands.id, { onDelete: "cascade" }),
  marginPercent: real("margin_percent"),
  updatedBy: integer("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * The range of a product. `manual` rows were set by an admin and are kept when
 * ranges are re-detected; a manual row with no line means "no range".
 */
export const productLineMembers = pgTable(
  "product_line_members",
  {
    productId: integer("product_id")
      .primaryKey()
      .references(() => products.id, { onDelete: "cascade" }),
    lineId: integer("line_id").references(() => productLines.id, { onDelete: "cascade" }),
    manual: boolean("manual").notNull().default(false),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("product_line_members_line_idx").on(t.lineId)],
);

/**
 * Purchase conditions for a whole range (lineId set) or a whole brand (lineId
 * null), valid between two dates (open ends allowed), from a given depot.
 * Applies to every product of the range unless the product has its own value
 * in purchase_terms; the range wins over the brand-wide row.
 */
export const lineTerms = pgTable(
  "line_terms",
  {
    id: serial("id").primaryKey(),
    brandId: integer("brand_id")
      .notNull()
      .references(() => brands.id, { onDelete: "cascade" }),
    lineId: integer("line_id").references(() => productLines.id, { onDelete: "cascade" }),
    discountPercent: real("discount_percent"),
    promoBuyQty: integer("promo_buy_qty"),
    promoFreeQty: integer("promo_free_qty"),
    startsOn: date("starts_on", { mode: "string" }),
    endsOn: date("ends_on", { mode: "string" }),
    depot: varchar("depot", { length: 120 }),
    note: text("note"),
    updatedBy: integer("updated_by").references(() => users.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [index("line_terms_brand_idx").on(t.brandId, t.lineId)],
);

/**
 * Visual fingerprint of a product photo (difference hash, 256 bits as hex),
 * cached by URL: compares a VeraPara photo with a supplier's article photo.
 */
export const imageFingerprints = pgTable("image_fingerprints", {
  url: text("url").primaryKey(),
  hash: varchar("hash", { length: 64 }),
  error: text("error"),
  fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
});

export type Supplier = typeof suppliers.$inferSelect;
export type SupplierItem = typeof supplierItems.$inferSelect;
export type Merchant = typeof merchants.$inferSelect;
export type Product = typeof products.$inferSelect;
export type MerchantOffer = typeof merchantOffers.$inferSelect;
export type ScrapingJob = typeof scrapingJobs.$inferSelect;
export type User = typeof users.$inferSelect;
