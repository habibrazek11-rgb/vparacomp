import "server-only";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "../db/client";
import { suggestWithCost, type CostSuggestion, type PricingRules } from "../pricing";
import { normalizeText } from "../text/normalize";
import { costCtes } from "../verapara/cost-sql";
import { getPricingRules, getSettingsMap } from "./admin";

/**
 * Pricing board for VeraPara (/admin/tarifs) and competitor price moves
 * (/admin/suivi). Admin-only: callers sit behind requireRole. Purchase costs
 * come from the wholesale supplier tables and never reach the public site.
 */

export async function getMinMarginPercent(): Promise<number> {
  const v = Number((await getSettingsMap())["pricing.min_margin_percent"]);
  return Number.isFinite(v) && v >= 0 ? v : 15;
}

/* ------------------------------------------------------------------ */
/* Shared CTEs                                                         */
/* ------------------------------------------------------------------ */

/** VeraPara offers (one per product), cheapest supplier cost, current market. */
const BASE_CTE = sql`
  own as (
    select distinct on (o.product_id) o.product_id, o.id as offer_id, o.external_id, o.url as own_url,
      o.price_millimes as own_price, o.original_price_millimes as own_original, o.is_available as own_available,
      o.last_checked_at as own_checked_at
    from merchant_offers o join merchants m on m.id = o.merchant_id
    where m.is_own_store and o.status = 'active' and o.product_id is not null and o.price_millimes is not null
    order by o.product_id, o.is_available desc, o.price_millimes asc
  ),
  ${costCtes(sql`select product_id from own`)},
  comp as (
    select o.product_id,
      json_agg(json_build_object('merchant', m.name, 'slug', m.slug, 'price', o.price_millimes, 'available', o.is_available, 'url', o.url)
        order by o.is_available desc, o.price_millimes asc) as competitors,
      (min(o.price_millimes) filter (where o.is_available))::int as market_min,
      (count(distinct o.merchant_id) filter (where o.is_available))::int as competitor_count
    from merchant_offers o join merchants m on m.id = o.merchant_id
    where not m.is_own_store and m.is_active and o.status = 'active' and o.price_millimes is not null
      and o.product_id in (select product_id from own)
    group by o.product_id
  )`;

/** Competitor price changes (price A → price B) on products VeraPara sells. */
function movesCte(days: number) {
  return sql`
  moves as (
    select * from (
      select h.id as history_id, o.product_id, m.name as merchant, m.slug as merchant_slug, o.url as merchant_url, h.recorded_at,
        h.price_millimes as new_price, h.is_available,
        lag(h.price_millimes) over (partition by h.offer_id order by h.recorded_at, h.id) as old_price
      from price_history h
      join merchant_offers o on o.id = h.offer_id
      join merchants m on m.id = h.merchant_id and not m.is_own_store
      where o.product_id in (select product_id from own)
    ) x
    where recorded_at > now() - make_interval(days => ${days})
      and old_price is not null and new_price is not null and old_price <> new_price
  )`;
}

/* ------------------------------------------------------------------ */
/* Pricing board                                                       */
/* ------------------------------------------------------------------ */

export const BOARD_VIEWS = ["all", "changed", "lower", "raise", "below_cost", "promo", "negotiated", "to_link", "moved", "no_cost", "duplicate", "competitors_out", "no_competitor"] as const;
export const BOARD_SORTS = ["impact", "margin_asc", "gap_desc", "name"] as const;

export const boardFilterSchema = z.object({
  view: z.enum(BOARD_VIEWS).catch("all"),
  q: z.string().trim().max(120).optional().catch(undefined),
  sort: z.enum(BOARD_SORTS).catch("impact"),
  days: z.coerce.number().int().min(1).max(90).catch(7),
  page: z.coerce.number().int().min(1).max(5000).catch(1),
});
export type BoardFilters = z.infer<typeof boardFilterSchema>;

export function parseBoardFilters(sp: Record<string, string | string[] | undefined>): BoardFilters {
  const flat = Object.fromEntries(Object.entries(sp).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]));
  return boardFilterSchema.parse(flat);
}

/** Purchase terms in effect (negotiated value, else supplier catalogue) and their source values. */
export type CostColumns = {
  cost: number | null;
  cost_ttc: number | null;
  discount: number;
  promo_buy: number | null;
  promo_free: number | null;
  supplier_ttc: number | null;
  supplier_promo_buy: number | null;
  supplier_promo_free: number | null;
  supplier_availability: string | null;
  supplier_code: string | null;
  supplier_item_id: number | null;
  supplier_title: string | null;
  supplier_ht: number | null;
  supplier_vat: number | null;
  supplier_stock_limited: boolean | null;
  terms_ttc: number | null;
  terms_discount: number | null;
  terms_promo_buy: number | null;
  terms_promo_free: number | null;
  terms_min_margin: number | null;
  terms_note: string | null;
  terms_updated_at: string | null;
  /** Range of the product, and the range (or brand-wide) conditions in effect today, if any. */
  product_line_id: number | null;
  product_line_name: string | null;
  line_terms_id: number | null;
  line_terms_line_id: number | null;
  line_discount: number | null;
  line_promo_buy: number | null;
  line_promo_free: number | null;
  line_depot: string | null;
  line_ends_on: string | null;
  /** Target margins set on the product's range and brand (the product's own is terms_min_margin). */
  line_margin: number | null;
  brand_margin: number | null;
};

export type MarginSource = "produit" | "gamme" | "marque" | "défaut";

/** Target margin of a product: its own, else its range's, else its brand's, else the default. */
export function targetMargin(r: Pick<CostColumns, "terms_min_margin" | "line_margin" | "brand_margin">, defaultMargin: number): { margin: number; source: MarginSource } {
  if (r.terms_min_margin !== null) return { margin: r.terms_min_margin, source: "produit" };
  if (r.line_margin !== null) return { margin: r.line_margin, source: "gamme" };
  if (r.brand_margin !== null) return { margin: r.brand_margin, source: "marque" };
  return { margin: defaultMargin, source: "défaut" };
}

const COST_COLUMNS = sql`cost.cost, cost.cost_ttc, cost.discount, cost.promo_buy, cost.promo_free, cost.supplier_ttc, cost.supplier_promo_buy,
  cost.supplier_promo_free, cost.supplier_availability, cost.supplier_code, cost.terms_ttc, cost.terms_discount, cost.terms_promo_buy,
  cost.terms_promo_free, cost.terms_min_margin, cost.terms_note, cost.terms_updated_at, cost.supplier_item_id, cost.supplier_title,
  cost.supplier_ht, cost.supplier_vat, cost.supplier_stock_limited, cost.product_line_id, cost.product_line_name, cost.line_terms_id,
  cost.line_terms_line_id, cost.line_discount, cost.line_promo_buy, cost.line_promo_free, cost.line_depot, cost.line_ends_on, cost.line_margin, cost.brand_margin`;

export type CompetitorPrice ={ merchant: string; slug: string; price: number; available: boolean; url: string };

type BoardRowData = {
  product_id: number;
  slug: string;
  name: string;
  normalized_name: string;
  brand: string | null;
  brand_id: number | null;
  brand_slug: string | null;
  image_url: string | null;
  offer_id: number;
  external_id: string | null;
  own_url: string;
  own_price: number;
  own_original: number | null;
  own_available: boolean;
} & CostColumns & {
  competitors: CompetitorPrice[] | null;
  market_min: number | null;
  competitor_count: number;
  move_merchant: string | null;
  move_old: number | null;
  move_new: number | null;
  move_at: string | null;
  moves_up: number;
  moves_down: number;
  last_change_id: number | null;
  last_change_price: number | null;
  last_change_at: string | null;
  last_change_status: string | null;
  /** Price before that change, and the price before the first change made from vparacomp. */
  last_change_old: number | null;
  first_change_old: number | null;
  change_count: number;
  /** Best pending Santé Access proposal, for a product not linked to an article yet. */
  cand_item_id: number | null;
  cand_code: string | null;
  cand_title: string | null;
  cand_ttc: number | null;
  cand_buy: number | null;
  cand_free: number | null;
  cand_conf: number | null;
  cand_reasons: string[] | null;
  /** Pending "same product?" proposals: a competitors' product that may be this VeraPara product listed twice. */
  duplicates: DuplicateCandidate[] | null;
};

export type DuplicateCandidate = { id: number; name: string; slug: string; score: number; reasons: string[]; in_stock: number; min: number | null };

export type BoardRow = BoardRowData & { suggestion: CostSuggestion; deltaMillimes: number | null; target_margin: number; margin_source: MarginSource };

function matchesView(r: BoardRow, view: BoardFilters["view"]) {
  switch (view) {
    case "lower":
      return r.suggestion.action === "lower" && r.deltaMillimes !== null && r.deltaMillimes < 0;
    case "raise":
      return r.suggestion.action === "raise" && r.deltaMillimes !== null && r.deltaMillimes > 0;
    case "below_cost":
      return r.cost !== null && r.own_price <= r.cost;
    case "promo":
      return (r.promo_buy ?? 0) > 0 && (r.promo_free ?? 0) > 0;
    case "negotiated":
      return r.terms_ttc !== null || r.terms_discount !== null || r.terms_promo_buy !== null || r.terms_min_margin !== null;
    case "to_link":
      return r.supplier_item_id === null && r.cand_item_id !== null;
    case "moved":
      return r.move_at !== null;
    case "changed":
      return r.last_change_id !== null;
    case "no_cost":
      return r.cost === null;
    case "duplicate":
      return (r.duplicates?.length ?? 0) > 0;
    case "competitors_out":
      return (r.competitors?.length ?? 0) > 0 && r.market_min === null;
    case "no_competitor":
      return (r.competitors?.length ?? 0) === 0;
    default:
      return true;
  }
}

const BOARD_SORT: Record<BoardFilters["sort"], (a: BoardRow, b: BoardRow) => number> = {
  impact: (a, b) => Math.abs(b.deltaMillimes ?? 0) - Math.abs(a.deltaMillimes ?? 0) || a.name.localeCompare(b.name),
  margin_asc: (a, b) => (a.suggestion.marginPercent ?? Infinity) - (b.suggestion.marginPercent ?? Infinity) || a.name.localeCompare(b.name),
  gap_desc: (a, b) => gap(b) - gap(a) || a.name.localeCompare(b.name),
  name: (a, b) => a.name.localeCompare(b.name),
};
const changeTime = (r: BoardRow) => (r.last_change_at ? new Date(r.last_change_at).getTime() : 0);
const byChangeDate = (a: BoardRow, b: BoardRow) => changeTime(b) - changeTime(a) || a.name.localeCompare(b.name);
function gap(r: BoardRow) {
  return r.market_min ? (r.own_price - r.market_min) / r.market_min : -Infinity;
}

async function loadBoard(days: number, rules: PricingRules, minMargin: number): Promise<BoardRow[]> {
  const res = await getDb().execute<BoardRowData>(sql`
    with ${BASE_CTE}, ${movesCte(days)},
    move_stats as (
      select product_id, count(*) filter (where new_price > old_price)::int as moves_up, count(*) filter (where new_price < old_price)::int as moves_down
      from moves group by product_id
    ),
    last_move as (
      select distinct on (product_id) product_id, merchant as move_merchant, old_price as move_old, new_price as move_new, recorded_at as move_at
      from moves order by product_id, recorded_at desc
    ),
    last_change as (
      select distinct on (product_id) product_id, id as last_change_id, new_price_millimes as last_change_price,
        old_price_millimes as last_change_old, created_at as last_change_at, status as last_change_status,
        (first_value(old_price_millimes) over (partition by product_id order by created_at, id)) as first_change_old,
        (count(*) over (partition by product_id))::int as change_count
      from own_price_changes where product_id is not null order by product_id, created_at desc, id desc
    ),
    cand as (
      select distinct on (si.candidate_product_id) si.candidate_product_id as product_id, si.id as cand_item_id, si.code as cand_code,
        si.title as cand_title, si.price_ttc_millimes as cand_ttc, si.promo_buy_qty as cand_buy, si.promo_free_qty as cand_free,
        si.match_confidence as cand_conf, si.match_reasons as cand_reasons
      from supplier_items si
      where si.status = 'active' and si.match_status = 'pending_review' and si.candidate_product_id in (select product_id from own)
      order by si.candidate_product_id, si.match_confidence desc nulls last, si.id
    ),
    dup as (
      select d.own_product_id as product_id,
        json_agg(json_build_object('id', d.id, 'name', q.name, 'slug', q.slug, 'score', d.score, 'reasons', d.reasons,
          'in_stock', q.in_stock_offer_count, 'min', q.min_price_millimes) order by d.score desc) as duplicates
      from own_duplicate_candidates d join products q on q.id = d.other_product_id and q.merged_into_id is null
      where d.status = 'pending' and d.own_product_id in (select product_id from own)
      group by d.own_product_id
    )
    select p.id as product_id, p.slug, p.name, p.normalized_name, b.name as brand, p.brand_id, b.slug as brand_slug, p.image_url,
      own.offer_id, own.external_id, own.own_url, own.own_price, own.own_original, own.own_available,
      ${COST_COLUMNS},
      comp.competitors, comp.market_min, coalesce(comp.competitor_count, 0) as competitor_count,
      lm.move_merchant, lm.move_old, lm.move_new, lm.move_at,
      coalesce(ms.moves_up, 0) as moves_up, coalesce(ms.moves_down, 0) as moves_down,
      lc.last_change_id, lc.last_change_price, lc.last_change_at, lc.last_change_status, lc.last_change_old, lc.first_change_old,
      coalesce(lc.change_count, 0) as change_count,
      cand.cand_item_id, cand.cand_code, cand.cand_title, cand.cand_ttc, cand.cand_buy, cand.cand_free, cand.cand_conf, cand.cand_reasons,
      dup.duplicates
    from own
    join products p on p.id = own.product_id and p.merged_into_id is null
    left join brands b on b.id = p.brand_id
    left join cost on cost.product_id = own.product_id
    left join comp on comp.product_id = own.product_id
    left join last_move lm on lm.product_id = own.product_id
    left join move_stats ms on ms.product_id = own.product_id
    left join last_change lc on lc.product_id = own.product_id
    left join cand on cand.product_id = own.product_id and cost.supplier_item_id is null
    left join dup on dup.product_id = own.product_id`);
  return res.rows.map((r) => {
    const t = targetMargin(r, minMargin);
    const suggestion = suggestWithCost(r.own_price, r.market_min, r.cost, rules, t.margin);
    const deltaMillimes = suggestion.suggestedMillimes !== null ? suggestion.suggestedMillimes - r.own_price : null;
    return { ...r, suggestion, deltaMillimes, target_margin: t.margin, margin_source: t.source };
  });
}

export type BoardKpis = Record<(typeof BOARD_VIEWS)[number], number> & { withCost: number; withCompetitor: number; avgMargin: number | null };

function filterBoard(all: BoardRow[], f: BoardFilters) {
  const toks = f.q ? normalizeText(f.q).split(" ").filter((t) => t.length >= 2).slice(0, 6) : [];
  return all
    .filter((r) => matchesView(r, f.view))
    .filter((r) =>
      toks.every((t) => r.normalized_name.includes(t) || (r.supplier_code ?? "").toLowerCase().startsWith(t) || (r.brand ?? "").toLowerCase().includes(t)),
    )
    // "Prix modifiés": most recent change first unless another order was picked.
    .sort(f.view === "changed" && f.sort === "impact" ? byChangeDate : BOARD_SORT[f.sort]);
}

/** Competitor stores, for one column each in the price matrix. */
export async function getCompetitorColumns(): Promise<{ slug: string; name: string }[]> {
  return getMerchantOptions();
}

export async function getPricingBoard(f: BoardFilters, perPage = 50) {
  const [rules, minMargin, merchants] = await Promise.all([getPricingRules(), getMinMarginPercent(), getCompetitorColumns()]);
  const all = await loadBoard(f.days, rules, minMargin);
  const margins = all.map((r) => r.suggestion.marginPercent).filter((x): x is number => x !== null);
  const counts = Object.fromEntries(BOARD_VIEWS.map((v) => [v, v === "all" ? all.length : all.filter((r) => matchesView(r, v)).length])) as Record<
    (typeof BOARD_VIEWS)[number],
    number
  >;
  const kpis: BoardKpis = {
    ...counts,
    withCost: all.filter((r) => r.cost !== null).length,
    withCompetitor: all.filter((r) => r.market_min !== null).length,
    avgMargin: margins.length ? Math.round((margins.reduce((a, b) => a + b, 0) / margins.length) * 10) / 10 : null,
  };
  const filtered = filterBoard(all, f);
  const total = filtered.length;
  const pageCount = Math.max(1, Math.ceil(total / perPage));
  const page = Math.min(f.page, pageCount);
  return { rules, minMargin, merchants, kpis, total, page, pageCount, items: filtered.slice((page - 1) * perPage, page * perPage) };
}

/** Every VeraPara product of one brand, with costs and suggestions (for /admin/gammes). */
export async function getBoardRowsForBrand(brandId: number) {
  const [rules, minMargin] = await Promise.all([getPricingRules(), getMinMarginPercent()]);
  const rows = (await loadBoard(7, rules, minMargin)).filter((r) => r.brand_id === brandId).sort((a, b) => a.name.localeCompare(b.name));
  return { rules, minMargin, rows };
}

/** Every row of the current view, for the CSV export. */
export async function getPricingBoardForExport(f: BoardFilters) {
  const [rules, minMargin, merchants] = await Promise.all([getPricingRules(), getMinMarginPercent(), getCompetitorColumns()]);
  return { merchants, items: filterBoard(await loadBoard(f.days, rules, minMargin), f) };
}

/* ------------------------------------------------------------------ */
/* Competitor moves                                                    */
/* ------------------------------------------------------------------ */

export const moveFilterSchema = z.object({
  direction: z.enum(["all", "up", "down"]).catch("all"),
  merchant: z.string().trim().max(64).regex(/^[a-z0-9-]+$/).optional().catch(undefined),
  days: z.coerce.number().int().min(1).max(90).catch(7),
  impact: z.enum(["all", "crossed"]).catch("all"),
  page: z.coerce.number().int().min(1).max(5000).catch(1),
});
export type MoveFilters = z.infer<typeof moveFilterSchema>;

export function parseMoveFilters(sp: Record<string, string | string[] | undefined>): MoveFilters {
  const flat = Object.fromEntries(Object.entries(sp).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]));
  return moveFilterSchema.parse(flat);
}

type MoveRowData = {
  history_id: number;
  product_id: number;
  slug: string;
  name: string;
  merchant: string;
  merchant_slug: string;
  merchant_url: string;
  recorded_at: string;
  old_price: number;
  new_price: number;
  is_available: boolean;
  own_price: number;
  own_url: string;
  cost: number | null;
  terms_min_margin: number | null;
  line_margin: number | null;
  brand_margin: number | null;
  market_min: number | null;
  total: number;
};

export type MoveRow = MoveRowData & {
  changePercent: number;
  /** The competitor moved across VeraPara's price (now cheaper, or no longer cheaper). */
  crossed: "now_below" | "now_above" | null;
  suggestion: CostSuggestion;
};

export type MoveKpis = { up: number; down: number; nowBelow: number; products: number };

export async function getCompetitorMoves(f: MoveFilters, perPage = 50) {
  const [rules, minMargin] = await Promise.all([getPricingRules(), getMinMarginPercent()]);
  const where = sql.join(
    [
      sql`true`,
      f.direction === "up" ? sql`mv.new_price > mv.old_price` : f.direction === "down" ? sql`mv.new_price < mv.old_price` : sql`true`,
      f.merchant ? sql`mv.merchant_slug = ${f.merchant}` : sql`true`,
      f.impact === "crossed"
        ? sql`((mv.new_price < own.own_price and mv.old_price >= own.own_price) or (mv.new_price >= own.own_price and mv.old_price < own.own_price))`
        : sql`true`,
    ],
    sql` and `,
  );
  const db = getDb();
  const [res, k] = await Promise.all([
    db.execute<MoveRowData>(sql`
      with ${BASE_CTE}, ${movesCte(f.days)}
      select mv.history_id, mv.product_id, p.slug, p.name, mv.merchant, mv.merchant_slug, mv.merchant_url, mv.recorded_at,
        mv.old_price, mv.new_price, mv.is_available, own.own_price, own.own_url, cost.cost, cost.terms_min_margin, cost.line_margin, cost.brand_margin, comp.market_min,
        count(*) over ()::int as total
      from moves mv
      join own on own.product_id = mv.product_id
      join products p on p.id = mv.product_id
      left join cost on cost.product_id = mv.product_id
      left join comp on comp.product_id = mv.product_id
      where ${where}
      order by mv.recorded_at desc, mv.history_id desc
      limit ${perPage} offset ${(f.page - 1) * perPage}`),
    db.execute<MoveKpis>(sql`
      with ${BASE_CTE}, ${movesCte(f.days)}
      select count(*) filter (where mv.new_price > mv.old_price)::int as up,
        count(*) filter (where mv.new_price < mv.old_price)::int as down,
        count(*) filter (where mv.new_price < own.own_price and mv.old_price >= own.own_price)::int as "nowBelow",
        count(distinct mv.product_id)::int as products
      from moves mv join own on own.product_id = mv.product_id`),
  ]);
  const total = res.rows[0]?.total ?? 0;
  const items: MoveRow[] = res.rows.map((r) => ({
    ...r,
    changePercent: Math.round(((r.new_price - r.old_price) / r.old_price) * 1000) / 10,
    crossed:
      r.new_price < r.own_price && r.old_price >= r.own_price ? "now_below" : r.new_price >= r.own_price && r.old_price < r.own_price ? "now_above" : null,
    suggestion: suggestWithCost(r.own_price, r.market_min, r.cost, rules, targetMargin(r, minMargin).margin),
  }));
  return { rules, minMargin, kpis: k.rows[0], total, page: f.page, pageCount: Math.max(1, Math.ceil(total / perPage)), items };
}

/* ------------------------------------------------------------------ */
/* Change log                                                          */
/* ------------------------------------------------------------------ */

export type OwnPriceChange = {
  id: number;
  product_id: number | null;
  slug: string | null;
  product_name: string;
  old_price_millimes: number;
  new_price_millimes: number;
  cost_millimes: number | null;
  market_min_millimes: number | null;
  source: string;
  status: string;
  reverts_id: number | null;
  created_at: string;
  reverted_at: string | null;
  user_email: string | null;
  /** Only the latest applied change of a product can be undone. */
  can_revert: boolean;
};

export async function getOwnPriceChanges(limit = 30): Promise<OwnPriceChange[]> {
  const res = await getDb().execute<OwnPriceChange>(sql`
    select c.id, c.product_id, p.slug, c.product_name, c.old_price_millimes, c.new_price_millimes, c.cost_millimes, c.market_min_millimes,
      c.source, c.status, c.reverts_id, c.created_at, c.reverted_at, u.email as user_email,
      (c.status = 'applied' and not exists (
        select 1 from own_price_changes n where n.shop_product_id = c.shop_product_id and n.id > c.id
      )) as can_revert
    from own_price_changes c
    left join products p on p.id = c.product_id
    left join users u on u.id = c.user_id
    order by c.created_at desc, c.id desc
    limit ${limit}`);
  return res.rows;
}

export async function getMerchantOptions() {
  const res = await getDb().execute<{ slug: string; name: string }>(sql`select slug, name from merchants where not is_own_store and is_active order by name`);
  return res.rows;
}
