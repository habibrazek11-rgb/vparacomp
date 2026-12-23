import "server-only";
import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "../db/client";
import { suggestWithCost, type CostSuggestion, type PricingRules } from "../pricing";
import { approveSafeSupplierProposals } from "../suppliers/bulk-approve";
import { normalizeText } from "../text/normalize";
import { getPricingRules, getSettingsMap } from "./admin";

/**
 * Wholesale purchase prices compared with VeraPara's selling price and the
 * retail market. Admin-only (analyst/admin): every caller sits behind
 * requireRole, and no public query touches the supplier tables.
 */

export const SUPPLIER_VIEWS = ["all", "sold", "opportunities", "alerts", "promo", "review", "unmatched"] as const;
export const SUPPLIER_SORTS = ["margin_asc", "margin_desc", "market_margin_desc", "promo_desc", "cost_desc", "name"] as const;

export const supplierFilterSchema = z.object({
  supplier: z.string().trim().max(64).regex(/^[a-z0-9-]+$/).optional().catch(undefined),
  view: z.enum(SUPPLIER_VIEWS).catch("all"),
  q: z.string().trim().max(120).optional().catch(undefined),
  stock: z.enum(["all", "in_stock"]).catch("all"),
  sort: z.enum(SUPPLIER_SORTS).catch("name"),
  page: z.coerce.number().int().min(1).max(5000).catch(1),
});
export type SupplierFilters = z.infer<typeof supplierFilterSchema>;

export function parseSupplierFilters(sp: Record<string, string | string[] | undefined>): SupplierFilters {
  const flat = Object.fromEntries(Object.entries(sp).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]));
  return supplierFilterSchema.parse(flat);
}

export type SupplierSummary = {
  id: number;
  slug: string;
  name: string;
  base_url: string;
  adapter_key: string;
  is_active: boolean;
  last_sync_at: string | null;
  last_sync_status: string;
  last_sync_message: string | null;
  last_sync_duration_ms: number | null;
  sync_requested_at: string | null;
  sync_started_at: string | null;
  sync_frequency_minutes: number;
  item_count: number;
};

export async function listSuppliers(): Promise<SupplierSummary[]> {
  const res = await getDb().execute<SupplierSummary>(sql`select id, slug, name, base_url, adapter_key, is_active, last_sync_at, last_sync_status, last_sync_message,
    last_sync_duration_ms, sync_requested_at, sync_started_at, sync_frequency_minutes, item_count from suppliers order by id`);
  return res.rows;
}

export type SupplierRowData = {
  item_id: number;
  code: string | null;
  title: string;
  image_url: string | null;
  price_ht: number | null;
  vat_percent: number | null;
  price_ttc: number | null;
  promo_buy: number | null;
  promo_free: number | null;
  cost: number | null;
  availability: string;
  stock_limited: boolean;
  match_status: string;
  match_confidence: number | null;
  match_reasons: string[];
  product_id: number | null;
  slug: string | null;
  product_name: string | null;
  brand_name: string | null;
  candidate_id: number | null;
  candidate_slug: string | null;
  candidate_name: string | null;
  own_price: number | null;
  own_available: boolean | null;
  own_url: string | null;
  market_min: number | null;
  market_max: number | null;
  competitor_count: number;
  cheapest_merchant: string | null;
  cheapest_url: string | null;
  margin: number | null;
  market_margin: number | null;
};

export type SupplierItemView = SupplierRowData & { suggestion: CostSuggestion };

function supplierCte(supplierSlug?: string) {
  return sql`
    with linked as (
      select distinct si.product_id from supplier_items si where si.product_id is not null and si.status = 'active'
    ),
    own as (
      select distinct on (o.product_id) o.product_id, o.url as own_url, o.price_millimes as own_price, o.is_available as own_available
      from merchant_offers o join merchants m on m.id = o.merchant_id
      where m.is_own_store and o.status = 'active' and o.product_id in (select product_id from linked) and o.price_millimes is not null
      order by o.product_id, o.is_available desc, o.price_millimes asc
    ),
    comp as (
      select o.product_id, min(o.price_millimes)::int as market_min, max(o.price_millimes)::int as market_max,
        count(distinct o.merchant_id)::int as competitor_count,
        (array_agg(m.name order by o.price_millimes asc))[1] as cheapest_merchant,
        (array_agg(o.url order by o.price_millimes asc))[1] as cheapest_url
      from merchant_offers o join merchants m on m.id = o.merchant_id
      where not m.is_own_store and m.is_active and o.status = 'active' and o.is_available and o.price_millimes is not null
        and o.product_id in (select product_id from linked)
      group by o.product_id
    ),
    rows as (
      select si.id as item_id, si.code, si.title, si.normalized_title, si.image_url, si.price_ht_millimes as price_ht, si.vat_percent,
        si.price_ttc_millimes as price_ttc, si.promo_buy_qty as promo_buy, si.promo_free_qty as promo_free,
        si.effective_cost_millimes as cost, si.availability, si.stock_limited, si.match_status, si.match_confidence, si.match_reasons,
        si.product_id, p.slug, p.name as product_name, coalesce(b.name, sb.name) as brand_name,
        cp.id as candidate_id, cp.slug as candidate_slug, cp.name as candidate_name,
        own.own_price, own.own_available, own.own_url,
        comp.market_min, comp.market_max, coalesce(comp.competitor_count, 0) as competitor_count, comp.cheapest_merchant, comp.cheapest_url,
        own.own_price - si.effective_cost_millimes as margin,
        comp.market_min - si.effective_cost_millimes as market_margin
      from supplier_items si
      join suppliers s on s.id = si.supplier_id
      left join products p on p.id = si.product_id
      left join brands b on b.id = p.brand_id
      left join brands sb on sb.id = si.brand_id
      left join products cp on cp.id = si.candidate_product_id
      left join own on own.product_id = si.product_id
      left join comp on comp.product_id = si.product_id
      where si.status = 'active' ${supplierSlug ? sql`and s.slug = ${supplierSlug}` : sql``}
    )`;
}

function supplierWhere(f: Pick<SupplierFilters, "view" | "q" | "stock">): SQL {
  const parts: SQL[] = [sql`true`];
  switch (f.view) {
    case "sold":
      parts.push(sql`own_price is not null`);
      break;
    case "opportunities":
      parts.push(sql`product_id is not null and own_price is null and market_min is not null`);
      break;
    case "alerts":
      parts.push(sql`(own_price is not null and own_price <= cost) or (market_min is not null and market_min < cost)`);
      break;
    case "promo":
      parts.push(sql`promo_buy is not null`);
      break;
    case "review":
      parts.push(sql`match_status = 'pending_review'`);
      break;
    case "unmatched":
      parts.push(sql`match_status in ('unmatched', 'rejected')`);
      break;
  }
  if (f.stock === "in_stock") parts.push(sql`availability = 'in_stock'`);
  if (f.q) {
    const toks = normalizeText(f.q).split(" ").filter((t) => t.length >= 2).slice(0, 6);
    for (const t of toks) parts.push(sql`(normalized_title like ${"%" + t + "%"} or code ilike ${t + "%"})`);
  }
  return sql.join(parts, sql` and `);
}

const SORT_SQL: Record<(typeof SUPPLIER_SORTS)[number], SQL> = {
  margin_asc: sql`(margin::float / nullif(own_price, 0)) asc nulls last, title`,
  margin_desc: sql`(margin::float / nullif(own_price, 0)) desc nulls last, title`,
  market_margin_desc: sql`market_margin desc nulls last, title`,
  promo_desc: sql`(promo_free::float / nullif(promo_buy + promo_free, 0)) desc nulls last, title`,
  cost_desc: sql`cost desc nulls last, title`,
  name: sql`title asc`,
};

async function minMarginPercent(): Promise<number> {
  const v = Number((await getSettingsMap())["pricing.min_margin_percent"]);
  return Number.isFinite(v) && v >= 0 ? v : 15;
}

function withSuggestion(rows: SupplierRowData[], rules: PricingRules, minMargin: number): SupplierItemView[] {
  return rows.map((r) => ({ ...r, suggestion: suggestWithCost(r.product_id ? r.own_price : null, r.product_id ? r.market_min : null, r.cost, rules, minMargin) }));
}

export async function getSupplierComparison(f: SupplierFilters, perPage = 50) {
  const [rules, minMargin] = await Promise.all([getPricingRules(), minMarginPercent()]);
  const res = await getDb().execute<SupplierRowData & { total: number }>(sql`
    ${supplierCte(f.supplier)}
    select *, count(*) over ()::int as total from rows
    where ${supplierWhere(f)}
    order by ${SORT_SQL[f.sort]}
    limit ${perPage} offset ${(f.page - 1) * perPage}`);
  const total = res.rows[0]?.total ?? 0;
  return { rules, minMargin, total, page: f.page, pageCount: Math.max(1, Math.ceil(total / perPage)), items: withSuggestion(res.rows, rules, minMargin) };
}

export async function getSupplierComparisonForExport(f: SupplierFilters, cap = 50_000) {
  const [rules, minMargin] = await Promise.all([getPricingRules(), minMarginPercent()]);
  const res = await getDb().execute<SupplierRowData>(sql`
    ${supplierCte(f.supplier)}
    select * from rows where ${supplierWhere(f)} order by ${SORT_SQL[f.sort]} limit ${cap}`);
  return withSuggestion(res.rows, rules, minMargin);
}

export type SupplierKpis = {
  items: number;
  in_stock: number;
  promos: number;
  matched: number;
  sold: number;
  opportunities: number;
  alerts: number;
  sold_below_cost: number;
  review: number;
  unmatched: number;
  avg_margin_pct: number | null;
};

export async function getSupplierKpis(supplierSlug?: string): Promise<SupplierKpis> {
  const res = await getDb().execute<SupplierKpis>(sql`
    ${supplierCte(supplierSlug)}
    select
      count(*)::int as items,
      count(*) filter (where availability = 'in_stock')::int as in_stock,
      count(*) filter (where promo_buy is not null)::int as promos,
      count(*) filter (where product_id is not null)::int as matched,
      count(*) filter (where own_price is not null)::int as sold,
      count(*) filter (where product_id is not null and own_price is null and market_min is not null)::int as opportunities,
      count(*) filter (where (own_price is not null and own_price <= cost) or (market_min is not null and market_min < cost))::int as alerts,
      count(*) filter (where own_price is not null and own_price <= cost)::int as sold_below_cost,
      count(*) filter (where match_status = 'pending_review')::int as review,
      count(*) filter (where match_status in ('unmatched', 'rejected'))::int as unmatched,
      round(avg(margin::numeric / nullif(own_price, 0) * 100) filter (where own_price is not null), 1)::float as avg_margin_pct
    from rows`);
  return res.rows[0];
}

export async function getPendingSupplierReviews(): Promise<number> {
  const res = await getDb().execute<{ n: number }>(sql`select count(*)::int as n from supplier_items where status = 'active' and match_status = 'pending_review'`);
  return res.rows[0]?.n ?? 0;
}

/** How many pending proposals the bulk "Valider les propositions sûres" would link (nothing written). */
export async function countSafeSupplierProposals(): Promise<number> {
  return (await approveSafeSupplierProposals(getDb(), { dryRun: true })).count;
}
