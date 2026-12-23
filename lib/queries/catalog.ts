import "server-only";
import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "../db/client";
import { looksLikeBarcode, normalizeGtin, normalizeText } from "../text/normalize";
import { tndInputToMillimes } from "../money";

/* ------------------------------------------------------------------ */
/* Types                                                               */
/* ------------------------------------------------------------------ */

export type ProductCardData = {
  id: number;
  slug: string;
  name: string;
  brand_name: string | null;
  brand_slug: string | null;
  image_url: string | null;
  min_price_millimes: number | null;
  max_price_millimes: number | null;
  offer_count: number;
  in_stock_offer_count: number;
  max_discount_percent: number | null;
  size_value: number | null;
  size_unit: string | null;
  price_updated_at: string | null;
  best_merchant: string | null;
  best_original_price: number | null;
};

export const SORTS = ["relevance", "price_asc", "price_desc", "discount", "offers", "recent", "name"] as const;
export type Sort = (typeof SORTS)[number];

const numberish = z.preprocess((v) => (v === "" || v === undefined ? undefined : v), z.coerce.number().int().min(1).max(1000).optional());

/** Validated catalogue filters (from the URL search params). */
export const catalogFilterSchema = z.object({
  q: z.string().trim().max(120).optional().catch(undefined),
  brand: z.string().trim().max(160).regex(/^[a-z0-9-]+$/).optional().catch(undefined),
  category: z.string().trim().max(160).regex(/^[a-z0-9-]+$/).optional().catch(undefined),
  merchant: z.string().trim().max(64).regex(/^[a-z0-9-]+$/).optional().catch(undefined),
  min: z.string().trim().max(12).optional().catch(undefined),
  max: z.string().trim().max(12).optional().catch(undefined),
  stock: z.enum(["1"]).optional().catch(undefined),
  promo: z.enum(["1"]).optional().catch(undefined),
  sort: z.enum(SORTS).optional().catch(undefined),
  page: numberish.catch(undefined),
});
export type CatalogFilters = z.infer<typeof catalogFilterSchema>;

export function parseFilters(sp: Record<string, string | string[] | undefined>): CatalogFilters {
  const flat = Object.fromEntries(Object.entries(sp).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]));
  return catalogFilterSchema.parse(flat);
}

/* ------------------------------------------------------------------ */
/* Listing / search                                                    */
/* ------------------------------------------------------------------ */

const CARD_COLUMNS = sql`
  p.id, p.slug, p.name, b.name as brand_name, b.slug as brand_slug, p.image_url,
  p.min_price_millimes, p.max_price_millimes, p.offer_count, p.in_stock_offer_count,
  p.max_discount_percent, p.size_value, p.size_unit, p.price_updated_at,
  best.merchant_name as best_merchant, best.original_price as best_original_price`;

const BEST_OFFER_JOIN = sql`
  left join lateral (
    select m.name as merchant_name, o.original_price_millimes as original_price
    from merchant_offers o join merchants m on m.id = o.merchant_id
    where o.product_id = p.id and o.status = 'active' and o.price_millimes is not null
    order by o.is_available desc, o.price_millimes asc
    limit 1
  ) best on true`;

export type SearchResult = {
  items: ProductCardData[];
  total: number;
  page: number;
  perPage: number;
  pageCount: number;
  barcodeMatch: boolean;
  fuzzy: boolean;
};

export async function searchProducts(f: CatalogFilters, perPage = 24): Promise<SearchResult> {
  const db = getDb();
  const page = f.page ?? 1;
  const where: SQL[] = [sql`p.is_active and p.merged_into_id is null`];
  const q = f.q?.trim() ?? "";
  const nq = normalizeText(q);
  let barcodeMatch = false;
  let textCondition: SQL | null = null;

  if (q && looksLikeBarcode(q)) {
    const g = normalizeGtin(q) ?? q.replace(/\D/g, "");
    where.push(sql`(p.gtin = ${g} or exists (select 1 from merchant_offers o where o.product_id = p.id and o.gtin = ${g}))`);
    barcodeMatch = true;
  } else if (nq) {
    const toks = nq.split(" ").filter((t) => t.length >= 2).slice(0, 8);
    if (toks.length) {
      textCondition = sql`(${sql.join(toks.map((t) => sql`(p.normalized_name like ${"%" + t + "%"} or b.normalized_name like ${"%" + t + "%"})`), sql` and `)})`;
      where.push(textCondition);
    }
  }
  if (f.brand) where.push(sql`b.slug = ${f.brand}`);
  if (f.category) where.push(sql`c.slug = ${f.category}`);
  if (f.merchant)
    where.push(sql`exists (select 1 from merchant_offers o join merchants m on m.id = o.merchant_id where o.product_id = p.id and m.slug = ${f.merchant} and o.status = 'active')`);
  const min = f.min ? tndInputToMillimes(f.min) : null;
  const max = f.max ? tndInputToMillimes(f.max) : null;
  if (min !== null) where.push(sql`p.min_price_millimes >= ${min}`);
  if (max !== null) where.push(sql`p.min_price_millimes <= ${max}`);
  if (f.stock) where.push(sql`p.in_stock_offer_count > 0`);
  if (f.promo) where.push(sql`p.max_discount_percent > 0`);

  const sort = f.sort ?? (nq && !barcodeMatch ? "relevance" : "offers");
  const order = {
    relevance: nq ? sql`similarity(p.normalized_name, ${nq}) desc, p.offer_count desc` : sql`p.offer_count desc, p.id desc`,
    price_asc: sql`p.min_price_millimes asc nulls last`,
    price_desc: sql`p.min_price_millimes desc nulls last`,
    discount: sql`p.max_discount_percent desc nulls last`,
    offers: sql`p.offer_count desc, p.in_stock_offer_count desc, p.id desc`,
    recent: sql`p.price_updated_at desc nulls last`,
    name: sql`p.name asc`,
  }[sort];

  const run = async (conds: SQL[]) =>
    db.execute<ProductCardData & { total: number }>(sql`
      select ${CARD_COLUMNS}, count(*) over()::int as total
      from products p
      left join brands b on b.id = p.brand_id
      left join categories c on c.id = p.category_id
      ${BEST_OFFER_JOIN}
      where ${sql.join(conds, sql` and `)}
      order by ${order}, p.id
      limit ${perPage} offset ${(page - 1) * perPage}`);

  let res = await run(where);
  let fuzzy = false;
  // No exact token match: fall back to trigram similarity (typos, word order).
  if (!res.rows.length && nq && !barcodeMatch && page === 1) {
    const fallback = where.filter((w) => w !== textCondition);
    fallback.push(sql`(p.normalized_name % ${nq} or word_similarity(${nq}, p.normalized_name) > 0.45)`);
    res = await db.execute<ProductCardData & { total: number }>(sql`
      select ${CARD_COLUMNS}, count(*) over()::int as total
      from products p
      left join brands b on b.id = p.brand_id
      left join categories c on c.id = p.category_id
      ${BEST_OFFER_JOIN}
      where ${sql.join(fallback, sql` and `)}
      order by word_similarity(${nq}, p.normalized_name) desc, p.offer_count desc
      limit ${perPage}`);
    fuzzy = res.rows.length > 0;
  }
  const total = res.rows[0]?.total ?? 0;
  return { items: res.rows, total, page, perPage, pageCount: Math.max(1, Math.ceil(total / perPage)), barcodeMatch, fuzzy };
}

/** Instant search suggestions. */
export async function suggest(q: string) {
  const db = getDb();
  const nq = normalizeText(q).slice(0, 80);
  if (nq.length < 2) return { products: [], brands: [] };
  if (looksLikeBarcode(q)) {
    const g = normalizeGtin(q) ?? q.replace(/\D/g, "");
    const r = await db.execute<{ slug: string; name: string; image_url: string | null; min_price_millimes: number | null; offer_count: number }>(sql`
      select p.slug, p.name, p.image_url, p.min_price_millimes, p.offer_count from products p
      where p.is_active and (p.gtin = ${g} or exists (select 1 from merchant_offers o where o.product_id = p.id and o.gtin = ${g}))
      limit 5`);
    return { products: r.rows, brands: [] };
  }
  const toks = nq.split(" ").filter((t) => t.length >= 2).slice(0, 6);
  const [products, brands] = await Promise.all([
    db.execute<{ slug: string; name: string; image_url: string | null; min_price_millimes: number | null; offer_count: number }>(sql`
      select p.slug, p.name, p.image_url, p.min_price_millimes, p.offer_count
      from products p left join brands b on b.id = p.brand_id
      where p.is_active and ${sql.join(toks.map((t) => sql`(p.normalized_name like ${"%" + t + "%"} or b.normalized_name like ${"%" + t + "%"})`), sql` and `)}
      order by similarity(p.normalized_name, ${nq}) desc, p.offer_count desc
      limit 7`),
    db.execute<{ slug: string; name: string; product_count: number }>(sql`
      select slug, name, product_count from brands
      where product_count > 0 and (normalized_name like ${nq.replace(/\s/g, "") + "%"} or normalized_name % ${nq.replace(/\s/g, "")})
      order by product_count desc limit 3`),
  ]);
  return { products: products.rows, brands: brands.rows };
}

/* ------------------------------------------------------------------ */
/* Product detail                                                      */
/* ------------------------------------------------------------------ */

export type OfferRow = {
  id: number;
  merchant_id: number;
  merchant_slug: string;
  merchant_name: string;
  merchant_allowed_hosts: string[];
  is_own_store: boolean;
  url: string;
  title: string;
  price_millimes: number | null;
  original_price_millimes: number | null;
  discount_percent: number | null;
  availability: "in_stock" | "out_of_stock" | "preorder" | "unknown";
  is_available: boolean;
  status: string;
  last_checked_at: string | null;
  last_changed_at: string | null;
  shipping_fee_millimes: number | null;
  merchant_shipping_fee: number | null;
  free_shipping_threshold: number | null;
  shipping_verified_at: string | null;
  variants: { label: string }[];
};

export async function getProductBySlug(slug: string) {
  const db = getDb();
  const res = await db.execute<{
    id: number;
    slug: string;
    name: string;
    gtin: string | null;
    description: string | null;
    image_url: string | null;
    size_value: number | null;
    size_unit: string | null;
    spf: string | null;
    unit_count: number | null;
    is_bundle: boolean;
    merged_into_id: number | null;
    min_price_millimes: number | null;
    max_price_millimes: number | null;
    offer_count: number;
    in_stock_offer_count: number;
    price_updated_at: string | null;
    brand_name: string | null;
    brand_slug: string | null;
    category_name: string | null;
    category_slug: string | null;
  }>(sql`
    select p.id, p.slug, p.name, p.gtin, p.description, p.image_url, p.size_value, p.size_unit, p.spf, p.unit_count, p.is_bundle,
      p.merged_into_id, p.min_price_millimes, p.max_price_millimes, p.offer_count, p.in_stock_offer_count, p.price_updated_at,
      b.name as brand_name, b.slug as brand_slug, c.name as category_name, c.slug as category_slug
    from products p left join brands b on b.id = p.brand_id left join categories c on c.id = p.category_id
    where p.slug = ${slug}`);
  const product = res.rows[0];
  if (!product) return null;
  if (product.merged_into_id) {
    const target = await db.execute<{ slug: string }>(sql`select slug from products where id = ${product.merged_into_id}`);
    return { redirectTo: target.rows[0]?.slug ?? null } as const;
  }
  const offers = await db.execute<OfferRow>(sql`
    select o.id, o.merchant_id, m.slug as merchant_slug, m.name as merchant_name, m.allowed_hosts as merchant_allowed_hosts,
      m.is_own_store, o.url, o.title, o.price_millimes, o.original_price_millimes, o.discount_percent, o.availability,
      o.is_available, o.status, o.last_checked_at, o.last_changed_at, o.shipping_fee_millimes,
      m.shipping_fee_millimes as merchant_shipping_fee, m.free_shipping_threshold_millimes as free_shipping_threshold,
      m.shipping_verified_at, o.variants
    from merchant_offers o join merchants m on m.id = o.merchant_id
    where o.product_id = ${product.id} and m.is_active and o.status in ('active', 'missing', 'removed')
    order by (o.status = 'active' and o.is_available) desc, o.price_millimes asc nulls last`);
  return { product, offers: offers.rows } as const;
}

export type HistoryPoint = {
  day: string;
  merchant: string;
  merchant_slug: string;
  price: number | null;
};

/** Daily price per merchant (last known price of each day) over `days`. */
export async function getPriceHistory(productId: number, days = 180): Promise<HistoryPoint[]> {
  const db = getDb();
  const res = await db.execute<HistoryPoint>(sql`
    select to_char(date_trunc('day', h.recorded_at), 'YYYY-MM-DD') as day, m.name as merchant, m.slug as merchant_slug,
      (array_agg(case when h.is_available then h.price_millimes end order by h.recorded_at desc))[1] as price
    from price_history h join merchants m on m.id = h.merchant_id
    where h.product_id = ${productId} and h.recorded_at > now() - make_interval(days => ${days})
    group by 1, 2, 3 order by 1`);
  return res.rows;
}

export async function getSimilarProducts(productId: number, brandSlug: string | null, limit = 8) {
  const db = getDb();
  const res = await db.execute<ProductCardData>(sql`
    select ${CARD_COLUMNS}
    from products p left join brands b on b.id = p.brand_id
    ${BEST_OFFER_JOIN}
    where p.is_active and p.id <> ${productId} and p.in_stock_offer_count > 0
      ${brandSlug ? sql`and b.slug = ${brandSlug}` : sql``}
      and p.category_id = (select category_id from products where id = ${productId})
    order by p.offer_count desc, p.max_discount_percent desc nulls last
    limit ${limit}`);
  return res.rows;
}

/* ------------------------------------------------------------------ */
/* Home, taxonomy, merchants                                           */
/* ------------------------------------------------------------------ */

export async function getCatalogStats() {
  const db = getDb();
  const res = await db.execute<{ products: number; compared: number; offers: number; merchants: number; last_sync: string | null; promos: number }>(sql`
    select
      (select count(*)::int from products where is_active) as products,
      (select count(*)::int from products where is_active and offer_count > 1) as compared,
      (select count(*)::int from merchant_offers where status = 'active') as offers,
      (select count(*)::int from merchants where is_active) as merchants,
      (select max(last_checked_at) from merchant_offers) as last_sync,
      (select count(*)::int from products where is_active and max_discount_percent > 0 and in_stock_offer_count > 0) as promos`);
  return res.rows[0];
}

export async function getProductList(kind: "promotions" | "recent" | "compared", limit = 8) {
  const db = getDb();
  const filter = {
    promotions: sql`p.max_discount_percent > 0 and p.in_stock_offer_count > 0`,
    recent: sql`p.in_stock_offer_count > 0 and p.price_updated_at is not null`,
    compared: sql`p.offer_count > 2 and p.in_stock_offer_count > 1`,
  }[kind];
  const order = {
    promotions: sql`p.max_discount_percent desc`,
    recent: sql`p.price_updated_at desc`,
    compared: sql`(p.max_price_millimes - p.min_price_millimes)::float / nullif(p.max_price_millimes, 0) desc nulls last`,
  }[kind];
  const res = await db.execute<ProductCardData>(sql`
    select ${CARD_COLUMNS} from products p left join brands b on b.id = p.brand_id ${BEST_OFFER_JOIN}
    where p.is_active and ${filter} order by ${order}, p.id limit ${limit}`);
  return res.rows;
}

export async function listBrands() {
  const res = await getDb().execute<{ id: number; name: string; slug: string; product_count: number }>(sql`
    select id, name, slug, product_count from brands where product_count > 0 order by name`);
  return res.rows;
}

export async function getBrand(slug: string) {
  const res = await getDb().execute<{ id: number; name: string; slug: string; product_count: number }>(sql`
    select id, name, slug, product_count from brands where slug = ${slug}`);
  return res.rows[0] ?? null;
}

export async function listCategories() {
  const res = await getDb().execute<{ id: number; name: string; slug: string; product_count: number; min_price: number | null }>(sql`
    select c.id, c.name, c.slug, c.product_count,
      (select min(min_price_millimes) from products p where p.category_id = c.id and p.in_stock_offer_count > 0) as min_price
    from categories c where c.product_count > 0 order by c.product_count desc`);
  return res.rows;
}

export async function getCategory(slug: string) {
  const res = await getDb().execute<{ id: number; name: string; slug: string; product_count: number }>(sql`
    select id, name, slug, product_count from categories where slug = ${slug}`);
  return res.rows[0] ?? null;
}

export async function getTopBrands(limit = 12) {
  const res = await getDb().execute<{ name: string; slug: string; product_count: number }>(sql`
    select name, slug, product_count from brands where product_count > 0 order by product_count desc, name limit ${limit}`);
  return res.rows;
}

export type MerchantSummary = {
  id: number;
  slug: string;
  name: string;
  base_url: string;
  platform: string;
  is_own_store: boolean;
  offers: number;
  in_stock: number;
  promos: number;
  cheapest_count: number;
  last_checked: string | null;
  shipping_fee_millimes: number | null;
  free_shipping_threshold_millimes: number | null;
  shipping_verified_at: string | null;
  connection_status: string;
};

export async function listMerchants(): Promise<MerchantSummary[]> {
  const res = await getDb().execute<MerchantSummary>(sql`
    select m.id, m.slug, m.name, m.base_url, m.platform, m.is_own_store,
      count(o.id) filter (where o.status = 'active')::int as offers,
      count(o.id) filter (where o.status = 'active' and o.is_available)::int as in_stock,
      count(o.id) filter (where o.status = 'active' and o.is_available and o.discount_percent > 0)::int as promos,
      count(o.id) filter (where o.status = 'active' and o.is_available and p.offer_count > 1 and o.price_millimes = p.min_price_millimes)::int as cheapest_count,
      max(o.last_checked_at) as last_checked,
      m.shipping_fee_millimes, m.free_shipping_threshold_millimes, m.shipping_verified_at, m.connection_status
    from merchants m
    left join merchant_offers o on o.merchant_id = m.id
    left join products p on p.id = o.product_id
    where m.is_active
    group by m.id
    order by offers desc`);
  return res.rows;
}

export async function getMerchant(slug: string) {
  return (await listMerchants()).find((m) => m.slug === slug) ?? null;
}

export async function getStaleAfterHours(): Promise<number> {
  const res = await getDb().execute<{ value: unknown }>(sql`select value from settings where key = 'offers.stale_after_hours'`);
  return Number(res.rows[0]?.value) || 72;
}

export async function sitemapProducts(offset: number, limit: number) {
  const res = await getDb().execute<{ slug: string; updated_at: string }>(sql`
    select slug, updated_at from products where is_active and merged_into_id is null order by id offset ${offset} limit ${limit}`);
  return res.rows;
}

export async function countActiveProducts() {
  const res = await getDb().execute<{ n: number }>(sql`select count(*)::int as n from products where is_active and merged_into_id is null`);
  return res.rows[0]?.n ?? 0;
}
