import { sql, type SQL } from "drizzle-orm";

/**
 * SQL CTEs `sup`, `lt`, `cost_base`, `cost` giving one row per product with its
 * purchase terms and net unit cost. Same rule as `netUnitCost` / `mergeTerms`
 * in lib/pricing.ts, field by field:
 *   1. the product's own negotiated value (purchase_terms);
 *   2. the conditions of its range in effect today (line_terms), or else the
 *      brand-wide conditions: discount and free goods only;
 *   3. the supplier catalogue's best item (in stock first, then cheapest).
 * Also the target margins of the product's range and brand (`line_margin`,
 * `brand_margin`); the product's own one is `terms_min_margin`.
 *
 * `products` is a subquery returning the product ids to cover.
 */
export function costCtes(products: SQL): SQL {
  return sql`
  sup as (
    select distinct on (si.product_id) si.product_id, si.id as supplier_item_id, si.title as supplier_title, si.price_ht_millimes as supplier_ht,
      si.vat_percent as supplier_vat, si.stock_limited as supplier_stock_limited, si.price_ttc_millimes as supplier_ttc, si.promo_buy_qty as supplier_promo_buy,
      si.promo_free_qty as supplier_promo_free, si.availability as supplier_availability, si.code as supplier_code
    from supplier_items si
    where si.status = 'active' and si.price_ttc_millimes is not null and si.product_id in (${products})
    order by si.product_id, (si.availability = 'in_stock') desc, si.effective_cost_millimes asc nulls last
  ),
  lt as (
    select distinct on (pp.id) pp.id as product_id, pp.line_id as product_line_id, pl.name as product_line_name,
      t.id as line_terms_id, t.line_id as line_terms_line_id, t.discount_percent as line_discount,
      t.promo_buy_qty as line_promo_buy, t.promo_free_qty as line_promo_free, t.depot as line_depot, t.ends_on::text as line_ends_on,
      pl.margin_percent as line_margin, bp.margin_percent as brand_margin
    from (select p.id, p.brand_id, mem.line_id from products p left join product_line_members mem on mem.product_id = p.id
          where p.id in (${products})) pp
    left join product_lines pl on pl.id = pp.line_id
    left join brand_pricing bp on bp.brand_id = pp.brand_id
    left join line_terms t on t.brand_id = pp.brand_id and (t.line_id = pp.line_id or t.line_id is null)
      and (t.starts_on is null or t.starts_on <= current_date) and (t.ends_on is null or t.ends_on >= current_date)
    order by pp.id, (t.line_id is not null) desc, t.starts_on desc nulls last, t.updated_at desc
  ),
  cost_base as (
    select coalesce(sup.product_id, t.product_id) as product_id,
      sup.supplier_item_id, sup.supplier_title, sup.supplier_ht, sup.supplier_vat, sup.supplier_stock_limited,
      sup.supplier_ttc, sup.supplier_promo_buy, sup.supplier_promo_free, sup.supplier_availability, sup.supplier_code,
      t.price_ttc_millimes as terms_ttc, t.discount_percent as terms_discount, t.promo_buy_qty as terms_promo_buy,
      t.promo_free_qty as terms_promo_free, t.min_margin_percent as terms_min_margin, t.note as terms_note, t.updated_at as terms_updated_at,
      lt.product_line_id, lt.product_line_name, lt.line_terms_id, lt.line_terms_line_id, lt.line_discount, lt.line_promo_buy,
      lt.line_promo_free, lt.line_depot, lt.line_ends_on, lt.line_margin, lt.brand_margin,
      coalesce(t.price_ttc_millimes, sup.supplier_ttc) as cost_ttc,
      coalesce(t.discount_percent, lt.line_discount, 0)::float as discount,
      case when t.promo_buy_qty is not null or t.promo_free_qty is not null then t.promo_buy_qty
        when lt.line_promo_buy is not null or lt.line_promo_free is not null then lt.line_promo_buy
        else sup.supplier_promo_buy end as promo_buy,
      case when t.promo_buy_qty is not null or t.promo_free_qty is not null then t.promo_free_qty
        when lt.line_promo_buy is not null or lt.line_promo_free is not null then lt.line_promo_free
        else sup.supplier_promo_free end as promo_free
    from sup
    full join (select * from purchase_terms where product_id in (${products})) t on t.product_id = sup.product_id
    left join lt on lt.product_id = coalesce(sup.product_id, t.product_id)
  ),
  cost as (
    select *,
      case when cost_ttc is null or cost_ttc <= 0 then null else round((
        cost_ttc * (1 - least(greatest(discount, 0), 100) / 100.0)
        * case when coalesce(promo_buy, 0) > 0 and coalesce(promo_free, 0) > 0 then promo_buy::float / (promo_buy + promo_free) else 1 end
      )::numeric)::int end as cost
    from cost_base
  )`;
}
