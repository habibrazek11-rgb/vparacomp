import "server-only";
import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "../db/client";
import { explainMatches, VERA_SCOPE } from "../matching/auto-review";
import { normalizeText } from "../text/normalize";
import { rulesFromSettings, suggestPrice, type PricingRules, type Suggestion } from "../pricing";

/* ------------------------------------------------------------------ */
/* Settings                                                            */
/* ------------------------------------------------------------------ */

export async function getSettingsMap(): Promise<Record<string, unknown>> {
  const res = await getDb().execute<{ key: string; value: unknown }>(sql`select key, value from settings`);
  return Object.fromEntries(res.rows.map((r) => [r.key, r.value]));
}

export async function getPricingRules(): Promise<PricingRules> {
  return rulesFromSettings(await getSettingsMap());
}

/* ------------------------------------------------------------------ */
/* VeraPara vs market                                                  */
/* ------------------------------------------------------------------ */

export const POSITIONS = ["all", "beaten", "cheapest", "equal", "alone"] as const;
export const COMPARISON_SORTS = ["gap_desc", "gap_asc", "gap_pct_desc", "name", "competitors"] as const;

export const comparisonFilterSchema = z.object({
  position: z.enum(POSITIONS).catch("all"),
  q: z.string().trim().max(120).optional().catch(undefined),
  brand: z.string().trim().max(160).regex(/^[a-z0-9-]+$/).optional().catch(undefined),
  competitor: z.string().trim().max(64).regex(/^[a-z0-9-]+$/).optional().catch(undefined),
  sort: z.enum(COMPARISON_SORTS).catch("gap_desc"),
  page: z.coerce.number().int().min(1).max(5000).catch(1),
});
export type ComparisonFilters = z.infer<typeof comparisonFilterSchema>;

export function parseComparisonFilters(sp: Record<string, string | string[] | undefined>): ComparisonFilters {
  const flat = Object.fromEntries(Object.entries(sp).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]));
  return comparisonFilterSchema.parse(flat);
}

export type ComparisonRow = {
  product_id: number;
  slug: string;
  name: string;
  brand_name: string | null;
  image_url: string | null;
  own_offer_id: number;
  own_url: string;
  own_price: number;
  own_available: boolean;
  own_checked_at: string | null;
  market_min: number | null;
  market_max: number | null;
  competitor_count: number;
  cheapest_merchant: string | null;
  cheapest_url: string | null;
};

export type ComparisonItem = ComparisonRow & { suggestion: Suggestion };

/**
 * One row per VeraPara offer attached to a canonical product, with the lowest
 * *available* competitor price for the same product. A competitor filter
 * restricts the market to that merchant.
 */
function comparisonCte(competitor?: string) {
  return sql`
    with own as (
      select distinct on (o.product_id) o.id as own_offer_id, o.product_id, o.url as own_url, o.price_millimes as own_price,
        o.is_available as own_available, o.last_checked_at as own_checked_at
      from merchant_offers o join merchants m on m.id = o.merchant_id
      where m.is_own_store and o.status = 'active' and o.product_id is not null and o.price_millimes is not null
      order by o.product_id, o.is_available desc, o.price_millimes asc
    ),
    comp as (
      select o.product_id, min(o.price_millimes)::int as market_min, max(o.price_millimes)::int as market_max,
        count(distinct o.merchant_id)::int as competitor_count,
        (array_agg(m.name order by o.price_millimes asc))[1] as cheapest_merchant,
        (array_agg(o.url order by o.price_millimes asc))[1] as cheapest_url
      from merchant_offers o join merchants m on m.id = o.merchant_id
      where not m.is_own_store and m.is_active and o.status = 'active' and o.is_available and o.price_millimes is not null
        and o.product_id in (select product_id from own)
        ${competitor ? sql`and m.slug = ${competitor}` : sql``}
      group by o.product_id
    ),
    rows as (
      select p.id as product_id, p.slug, p.name, b.name as brand_name, b.slug as brand_slug, p.image_url, p.normalized_name,
        own.own_offer_id, own.own_url, own.own_price, own.own_available, own.own_checked_at,
        comp.market_min, comp.market_max, coalesce(comp.competitor_count, 0) as competitor_count,
        comp.cheapest_merchant, comp.cheapest_url,
        case when comp.market_min is null then 'alone'
             when own.own_price > comp.market_min then 'beaten'
             when own.own_price = comp.market_min then 'equal'
             else 'cheapest' end as position,
        own.own_price - comp.market_min as gap
      from own join products p on p.id = own.product_id left join brands b on b.id = p.brand_id
      left join comp on comp.product_id = own.product_id
    )`;
}

function comparisonWhere(f: Pick<ComparisonFilters, "position" | "q" | "brand">): SQL {
  const parts: SQL[] = [sql`true`];
  if (f.position !== "all") parts.push(sql`position = ${f.position}`);
  if (f.brand) parts.push(sql`brand_slug = ${f.brand}`);
  if (f.q) {
    const toks = normalizeText(f.q).split(" ").filter((t) => t.length >= 2).slice(0, 6);
    for (const t of toks) parts.push(sql`normalized_name like ${"%" + t + "%"}`);
  }
  return sql.join(parts, sql` and `);
}

const SORT_SQL: Record<(typeof COMPARISON_SORTS)[number], SQL> = {
  gap_desc: sql`gap desc nulls last, name`,
  gap_asc: sql`gap asc nulls last, name`,
  gap_pct_desc: sql`(gap::float / nullif(market_min, 0)) desc nulls last, name`,
  name: sql`name asc`,
  competitors: sql`competitor_count desc, gap desc nulls last`,
};

export async function getComparison(f: ComparisonFilters, perPage = 50) {
  const db = getDb();
  const rules = await getPricingRules();
  const res = await db.execute<ComparisonRow & { total: number }>(sql`
    ${comparisonCte(f.competitor)}
    select *, count(*) over ()::int as total from rows
    where ${comparisonWhere(f)}
    order by ${SORT_SQL[f.sort]}
    limit ${perPage} offset ${(f.page - 1) * perPage}`);
  const total = res.rows[0]?.total ?? 0;
  return {
    rules,
    total,
    page: f.page,
    pageCount: Math.max(1, Math.ceil(total / perPage)),
    items: res.rows.map((r) => ({ ...r, suggestion: suggestPrice(r.own_price, r.market_min, rules) })) as ComparisonItem[],
  };
}

/** Unpaginated rows for the CSV export (capped). */
export async function getComparisonForExport(f: ComparisonFilters, cap = 50_000) {
  const db = getDb();
  const rules = await getPricingRules();
  const res = await db.execute<ComparisonRow>(sql`
    ${comparisonCte(f.competitor)}
    select * from rows where ${comparisonWhere(f)} order by ${SORT_SQL[f.sort]} limit ${cap}`);
  return res.rows.map((r) => ({ ...r, suggestion: suggestPrice(r.own_price, r.market_min, rules) }));
}

export type DashboardKpis = {
  own_offers: number;
  matched: number;
  with_competitors: number;
  cheapest: number;
  equal: number;
  beaten: number;
  alone: number;
  avg_gap_pct_beaten: number | null;
  missing_products: number;
  own_merchant: string | null;
  own_last_sync: string | null;
};

export async function getDashboardKpis(): Promise<DashboardKpis> {
  const db = getDb();
  const res = await db.execute<DashboardKpis>(sql`
    ${comparisonCte()}
    select
      (select count(*)::int from merchant_offers o join merchants m on m.id = o.merchant_id where m.is_own_store and o.status = 'active') as own_offers,
      (select count(*)::int from rows) as matched,
      (select count(*)::int from rows where position <> 'alone') as with_competitors,
      (select count(*)::int from rows where position = 'cheapest') as cheapest,
      (select count(*)::int from rows where position = 'equal') as equal,
      (select count(*)::int from rows where position = 'beaten') as beaten,
      (select count(*)::int from rows where position = 'alone') as alone,
      (select round(avg(gap::numeric / market_min * 100), 1)::float from rows where position = 'beaten') as avg_gap_pct_beaten,
      (select count(*)::int from products p where p.is_active and p.merged_into_id is null and p.in_stock_offer_count > 0
         and not exists (select 1 from merchant_offers o join merchants m on m.id = o.merchant_id
                         where o.product_id = p.id and m.is_own_store and o.status = 'active')) as missing_products,
      (select name from merchants where is_own_store order by id limit 1) as own_merchant,
      (select last_sync_at from merchants where is_own_store order by id limit 1) as own_last_sync`);
  return res.rows[0];
}

export type CompetitorRanking = {
  slug: string;
  name: string;
  shared: number;
  cheaper_than_own: number;
  pricier_than_own: number;
  avg_diff_pct: number | null;
};

/** For products both carry: how often each competitor is cheaper than VeraPara. */
export async function getCompetitorRanking(): Promise<CompetitorRanking[]> {
  const res = await getDb().execute<CompetitorRanking>(sql`
    with own as (
      select distinct on (o.product_id) o.product_id, o.price_millimes as own_price
      from merchant_offers o join merchants m on m.id = o.merchant_id
      where m.is_own_store and o.status = 'active' and o.product_id is not null and o.price_millimes is not null
      order by o.product_id, o.is_available desc, o.price_millimes
    ),
    comp as (
      select distinct on (o.merchant_id, o.product_id) o.merchant_id, o.product_id, o.price_millimes
      from merchant_offers o join merchants m on m.id = o.merchant_id
      where not m.is_own_store and m.is_active and o.status = 'active' and o.is_available and o.price_millimes is not null
      order by o.merchant_id, o.product_id, o.price_millimes
    )
    select m.slug, m.name, count(*)::int as shared,
      count(*) filter (where comp.price_millimes < own.own_price)::int as cheaper_than_own,
      count(*) filter (where comp.price_millimes > own.own_price)::int as pricier_than_own,
      round(avg((comp.price_millimes - own.own_price)::numeric / own.own_price * 100), 1)::float as avg_diff_pct
    from comp join own on own.product_id = comp.product_id join merchants m on m.id = comp.merchant_id
    group by m.id order by cheaper_than_own desc, shared desc`);
  return res.rows;
}

export type PriceChange = {
  recorded_at: string;
  merchant: string;
  merchant_slug: string;
  product_slug: string;
  product_name: string;
  old_price: number;
  new_price: number;
  own_price: number | null;
};

/** Recent competitor price changes on products VeraPara also sells. */
export async function getCompetitorPriceChanges(days = 14, limit = 40): Promise<PriceChange[]> {
  const res = await getDb().execute<PriceChange>(sql`
    select h.recorded_at, m.name as merchant, m.slug as merchant_slug, p.slug as product_slug, p.name as product_name,
      prev.price_millimes as old_price, h.price_millimes as new_price,
      (select min(o2.price_millimes) from merchant_offers o2 join merchants m2 on m2.id = o2.merchant_id
        where o2.product_id = h.product_id and m2.is_own_store and o2.status = 'active')::int as own_price
    from price_history h
    join merchants m on m.id = h.merchant_id and not m.is_own_store
    join products p on p.id = h.product_id
    join lateral (
      select h2.price_millimes from price_history h2
      where h2.offer_id = h.offer_id and h2.recorded_at < h.recorded_at
      order by h2.recorded_at desc limit 1
    ) prev on true
    where h.recorded_at > now() - make_interval(days => ${days})
      and h.price_millimes is not null and prev.price_millimes is not null and h.price_millimes <> prev.price_millimes
      and exists (select 1 from merchant_offers o join merchants mo on mo.id = o.merchant_id
                  where o.product_id = h.product_id and mo.is_own_store and o.status = 'active')
    order by h.recorded_at desc
    limit ${limit}`);
  return res.rows;
}

export type MissingProduct = {
  id: number;
  slug: string;
  name: string;
  brand_name: string | null;
  image_url: string | null;
  offer_count: number;
  in_stock_offer_count: number;
  min_price_millimes: number | null;
  max_price_millimes: number | null;
};

/** Products sold by competitors but not (or no longer) by VeraPara. */
export async function getMissingFromOwnStore(opts: { page: number; brand?: string; q?: string }, perPage = 50) {
  const parts: SQL[] = [
    sql`p.is_active and p.merged_into_id is null and p.in_stock_offer_count > 0`,
    sql`not exists (select 1 from merchant_offers o join merchants m on m.id = o.merchant_id where o.product_id = p.id and m.is_own_store and o.status = 'active')`,
  ];
  if (opts.brand) parts.push(sql`b.slug = ${opts.brand}`);
  if (opts.q) for (const t of normalizeText(opts.q).split(" ").filter((x) => x.length >= 2).slice(0, 6)) parts.push(sql`p.normalized_name like ${"%" + t + "%"}`);
  const res = await getDb().execute<MissingProduct & { total: number }>(sql`
    select p.id, p.slug, p.name, b.name as brand_name, p.image_url, p.offer_count, p.in_stock_offer_count,
      p.min_price_millimes, p.max_price_millimes, count(*) over ()::int as total
    from products p left join brands b on b.id = p.brand_id
    where ${sql.join(parts, sql` and `)}
    order by p.in_stock_offer_count desc, p.offer_count desc, p.name
    limit ${perPage} offset ${(opts.page - 1) * perPage}`);
  const total = res.rows[0]?.total ?? 0;
  return { items: res.rows, total, pageCount: Math.max(1, Math.ceil(total / perPage)) };
}

/* ------------------------------------------------------------------ */
/* Matching review & duplicates                                        */
/* ------------------------------------------------------------------ */

export type ReviewCandidate = {
  match_id: number;
  score: number;
  reasons: string[];
  offer_id: number;
  offer_title: string;
  offer_url: string;
  offer_price: number | null;
  offer_image: string | null;
  offer_gtin: string | null;
  merchant: string;
  current_product_id: number | null;
  current_product_name: string | null;
  current_product_slug: string | null;
  current_offer_count: number | null;
  candidate_id: number;
  candidate_name: string;
  candidate_slug: string;
  candidate_image: string | null;
  candidate_gtin: string | null;
  candidate_offer_count: number;
  candidate_min_price: number | null;
  /** Why this proposal was not validated automatically. */
  review_reason: string | null;
  /** Median price of the proposed product's offers (for the price-gap check). */
  candidate_median: number | null;
};

export async function getReviewQueue(page = 1, perPage = 30, scope: "verapara" | "all" = "verapara") {
  const res = await getDb().execute<Omit<ReviewCandidate, "review_reason" | "candidate_median"> & { total: number }>(sql`
    select pm.id::int as match_id, pm.score, pm.reasons, o.id as offer_id, o.title as offer_title, o.url as offer_url,
      o.price_millimes as offer_price, o.image_url as offer_image, o.gtin as offer_gtin, m.name as merchant,
      cp.id as current_product_id, cp.name as current_product_name, cp.slug as current_product_slug, cp.offer_count as current_offer_count,
      p.id as candidate_id, p.name as candidate_name, p.slug as candidate_slug, p.image_url as candidate_image, p.gtin as candidate_gtin,
      p.offer_count as candidate_offer_count, p.min_price_millimes as candidate_min_price,
      count(*) over ()::int as total
    from product_matches pm
    join merchant_offers o on o.id = pm.offer_id
    join merchants m on m.id = o.merchant_id
    join products p on p.id = pm.product_id and p.merged_into_id is null
    left join products cp on cp.id = o.product_id
    where pm.status = 'pending' and o.match_status <> 'manual' and o.product_id is distinct from pm.product_id
        and exists (select 1 from merchant_offers c where c.product_id = pm.product_id and c.id <> o.id and c.status in ('active', 'missing'))
        ${scope === "verapara" ? VERA_SCOPE : sql``}
    order by pm.score desc, pm.id
    limit ${perPage} offset ${(page - 1) * perPage}`);
  const total = res.rows[0]?.total ?? 0;
  const why = await explainMatches(getDb(), res.rows.map((r) => r.match_id));
  const items: ReviewCandidate[] = res.rows.map((r) => ({
    ...r,
    review_reason: why.get(r.match_id)?.why ?? null,
    candidate_median: why.get(r.match_id)?.medianPrice ?? null,
  }));
  return { items, total, pageCount: Math.max(1, Math.ceil(total / perPage)) };
}

export type DuplicatePair = {
  a_id: number;
  a_name: string;
  a_slug: string;
  a_image: string | null;
  a_offers: number;
  a_min: number | null;
  b_id: number;
  b_name: string;
  b_slug: string;
  b_image: string | null;
  b_offers: number;
  b_min: number | null;
  brand_name: string | null;
  similarity: number;
};

/**
 * Likely duplicate canonical products: same brand, same size, SPF, bundle
 * flag and unit count, compatible barcodes, similar names, and never sold
 * twice by the same merchant (a store listing both is evidence they differ).
 */
export async function getDuplicateCandidates(limit = 60, minSimilarity = 0.55, veraOnly = false): Promise<DuplicatePair[]> {
  const db = getDb();
  const res = await db.execute<DuplicatePair>(sql`
    with own_ids as (select distinct vo.product_id from merchant_offers vo join merchants vm on vm.id = vo.merchant_id
      where vm.is_own_store and vo.status = 'active' and vo.product_id is not null)
    select a.id as a_id, a.name as a_name, a.slug as a_slug, a.image_url as a_image, a.offer_count as a_offers, a.min_price_millimes as a_min,
      b.id as b_id, b.name as b_name, b.slug as b_slug, b.image_url as b_image, b.offer_count as b_offers, b.min_price_millimes as b_min,
      br.name as brand_name, round(similarity(a.core_name, b.core_name)::numeric, 2)::float as similarity
    from products a
    join products b on b.brand_id = a.brand_id and b.id > a.id
      and b.core_name % a.core_name
      and b.size_value is not distinct from a.size_value and b.size_unit is not distinct from a.size_unit
      and coalesce(b.spf, '') = coalesce(a.spf, '') and b.is_bundle = a.is_bundle
      and coalesce(b.unit_count, 1) = coalesce(a.unit_count, 1) and coalesce(b.shade, '') = coalesce(a.shade, '')
      and (a.gtin is null or b.gtin is null or a.gtin = b.gtin)
    left join brands br on br.id = a.brand_id
    where a.is_active and b.is_active and a.merged_into_id is null and b.merged_into_id is null and a.brand_id is not null
      and similarity(a.core_name, b.core_name) >= ${minSimilarity}
      ${veraOnly ? sql`and (a.id in (select product_id from own_ids) or b.id in (select product_id from own_ids))` : sql``}
      and not exists (
        select 1 from merchant_offers oa join merchant_offers ob on ob.merchant_id = oa.merchant_id
        where oa.product_id = a.id and ob.product_id = b.id and oa.status = 'active' and ob.status = 'active')
      and not exists (
        select 1 from settings s cross join lateral jsonb_array_elements_text(case when jsonb_typeof(s.value) = 'array' then s.value else '[]'::jsonb end) d
        where s.key = 'duplicates.dismissed' and d = a.id || '-' || b.id)
    order by similarity desc, a.offer_count + b.offer_count desc
    limit ${limit}`);
  return res.rows;
}

/* ------------------------------------------------------------------ */
/* Scraping administration                                             */
/* ------------------------------------------------------------------ */

export type MerchantAdminRow = {
  id: number;
  slug: string;
  name: string;
  base_url: string;
  platform: string;
  is_own_store: boolean;
  is_active: boolean;
  connection_status: string;
  connection_message: string | null;
  last_sync_at: string | null;
  last_price_sync_at: string | null;
  last_sync_duration_ms: number | null;
  sync_frequency_minutes: number;
  price_sync_frequency_minutes: number;
  request_delay_ms: number;
  max_concurrency: number;
  shipping_fee_millimes: number | null;
  free_shipping_threshold_millimes: number | null;
  shipping_verified_at: string | null;
  shipping_source: string | null;
  offers_active: number;
  offers_available: number;
  offers_missing: number;
  offers_error: number;
  offers_matched: number;
  job_id: number | null;
  job_type: string | null;
  job_status: string | null;
  job_phase: string | null;
  job_discovered: number | null;
  job_processed: number | null;
  job_failed: number | null;
  job_started_at: string | null;
  job_heartbeat_at: string | null;
  last_error: string | null;
};

export async function getMerchantsAdmin(): Promise<MerchantAdminRow[]> {
  const res = await getDb().execute<MerchantAdminRow>(sql`
    select m.id, m.slug, m.name, m.base_url, m.platform, m.is_own_store, m.is_active, m.connection_status, m.connection_message,
      m.last_sync_at, m.last_price_sync_at, m.last_sync_duration_ms, m.sync_frequency_minutes, m.price_sync_frequency_minutes,
      m.request_delay_ms, m.max_concurrency, m.shipping_fee_millimes, m.free_shipping_threshold_millimes, m.shipping_verified_at,
      m.shipping_source,
      coalesce(s.active, 0) as offers_active, coalesce(s.available, 0) as offers_available, coalesce(s.missing, 0) as offers_missing,
      coalesce(s.errors, 0) as offers_error, coalesce(s.matched, 0) as offers_matched,
      j.id as job_id, j.type as job_type, j.status as job_status, j.phase as job_phase, j.discovered_count as job_discovered,
      j.processed_count as job_processed, j.failed_count as job_failed, j.started_at as job_started_at, j.heartbeat_at as job_heartbeat_at,
      (select error from scraping_jobs f where f.merchant_id = m.id and f.status = 'failed' and f.finished_at > coalesce(m.last_sync_at, 'epoch')
        order by f.finished_at desc limit 1) as last_error
    from merchants m
    left join lateral (
      select count(*) filter (where status = 'active')::int as active,
        count(*) filter (where status = 'active' and is_available)::int as available,
        count(*) filter (where status in ('missing', 'removed'))::int as missing,
        count(*) filter (where status = 'error')::int as errors,
        count(*) filter (where status = 'active' and product_id is not null)::int as matched
      from merchant_offers o where o.merchant_id = m.id
    ) s on true
    left join lateral (
      select * from scraping_jobs j where j.merchant_id = m.id and j.status in ('queued', 'running', 'paused')
      order by (j.status = 'running') desc, j.created_at desc limit 1
    ) j on true
    order by m.is_own_store desc, m.name`);
  return res.rows;
}

export type JobRow = {
  id: number;
  merchant_name: string | null;
  merchant_slug: string | null;
  type: string;
  status: string;
  phase: string;
  triggered_by: string;
  discovered_count: number;
  processed_count: number;
  succeeded_count: number;
  failed_count: number;
  skipped_count: number;
  new_offers_count: number;
  price_changes_count: number;
  missing_count: number;
  started_at: string | null;
  finished_at: string | null;
  heartbeat_at: string | null;
  duration_ms: number | null;
  error: string | null;
  created_at: string;
  options: Record<string, unknown>;
};

export async function getRecentJobs(limit = 40, merchantSlug?: string): Promise<JobRow[]> {
  const res = await getDb().execute<JobRow>(sql`
    select j.id, m.name as merchant_name, m.slug as merchant_slug, j.type, j.status, j.phase, j.triggered_by, j.discovered_count,
      j.processed_count, j.succeeded_count, j.failed_count, j.skipped_count, j.new_offers_count, j.price_changes_count,
      j.missing_count, j.started_at, j.finished_at, j.heartbeat_at, j.duration_ms, j.error, j.created_at, j.options
    from scraping_jobs j left join merchants m on m.id = j.merchant_id
    ${merchantSlug ? sql`where m.slug = ${merchantSlug}` : sql``}
    order by j.created_at desc limit ${limit}`);
  return res.rows;
}

export async function getJob(id: number): Promise<JobRow | null> {
  const res = await getDb().execute<JobRow>(sql`
    select j.id, m.name as merchant_name, m.slug as merchant_slug, j.type, j.status, j.phase, j.triggered_by, j.discovered_count,
      j.processed_count, j.succeeded_count, j.failed_count, j.skipped_count, j.new_offers_count, j.price_changes_count,
      j.missing_count, j.started_at, j.finished_at, j.heartbeat_at, j.duration_ms, j.error, j.created_at, j.options
    from scraping_jobs j left join merchants m on m.id = j.merchant_id where j.id = ${id}`);
  return res.rows[0] ?? null;
}

export type LogRow = {
  id: number;
  level: "debug" | "info" | "warn" | "error";
  message: string;
  url: string | null;
  created_at: string;
};

export async function getJobLogs(jobId: number, opts: { level?: string; page: number }, perPage = 200) {
  const levels = { error: ["error"], warn: ["warn", "error"], info: ["info", "warn", "error"] } as Record<string, string[]>;
  const allowed = opts.level && levels[opts.level];
  const res = await getDb().execute<LogRow & { total: number }>(sql`
    select id, level, message, url, created_at, count(*) over ()::int as total from scraping_logs
    where job_id = ${jobId} ${allowed ? sql`and level::text in (${sql.join(allowed.map((l) => sql`${l}`), sql`, `)})` : sql``}
    order by id desc limit ${perPage} offset ${(opts.page - 1) * perPage}`);
  const total = res.rows[0]?.total ?? 0;
  return { items: res.rows, total, pageCount: Math.max(1, Math.ceil(total / perPage)) };
}

export async function getJobItemSummary(jobId: number) {
  const res = await getDb().execute<{ status: string; n: number }>(sql`
    select status, count(*)::int as n from scraping_job_items where job_id = ${jobId} group by status`);
  return Object.fromEntries(res.rows.map((r) => [r.status, r.n])) as Record<string, number>;
}

export async function getFailedItems(jobId: number, limit = 50) {
  const res = await getDb().execute<{ url: string; error: string | null; attempts: number }>(sql`
    select url, error, attempts from scraping_job_items where job_id = ${jobId} and status = 'failed' order by id limit ${limit}`);
  return res.rows;
}

export async function getAdminCounts() {
  const res = await getDb().execute<{ pending_reviews: number; running_jobs: number; queued_jobs: number; failed_24h: number }>(sql`
    select
      (select count(*)::int from product_matches pm join merchant_offers o on o.id = pm.offer_id
        where pm.status = 'pending' and o.match_status <> 'manual' and o.product_id is distinct from pm.product_id
        and exists (select 1 from merchant_offers c where c.product_id = pm.product_id and c.id <> o.id and c.status in ('active', 'missing'))
        ${VERA_SCOPE}) as pending_reviews,
      (select count(*)::int from scraping_jobs where status = 'running') as running_jobs,
      (select count(*)::int from scraping_jobs where status = 'queued') as queued_jobs,
      (select count(*)::int from scraping_jobs where status = 'failed' and finished_at > now() - interval '24 hours') as failed_24h`);
  return res.rows[0];
}
