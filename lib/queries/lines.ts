import "server-only";
import { sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { getBoardRowsForBrand, type BoardRow } from "./pricing";

/**
 * Ranges ("gammes") and their purchase conditions, for /admin/gammes.
 * Admin-only: callers sit behind requireRole.
 */

export type LineBrand = {
  id: number;
  name: string;
  slug: string;
  products: number;
  in_line: number;
  lines: number;
  active_terms: number;
};

/** Brands VeraPara sells, most products first. */
export async function getLineBrands(): Promise<LineBrand[]> {
  const res = await getDb().execute<LineBrand>(sql`
    with own as (
      select distinct p.id, p.brand_id from merchant_offers o
      join merchants m on m.id = o.merchant_id and m.is_own_store
      join products p on p.id = o.product_id and p.merged_into_id is null
      where o.status = 'active' and p.brand_id is not null
    )
    select b.id, b.name, b.slug, count(*)::int as products,
      count(mem.line_id)::int as in_line,
      (select count(*) from product_lines l where l.brand_id = b.id)::int as lines,
      (select count(*) from line_terms t where t.brand_id = b.id
        and (t.starts_on is null or t.starts_on <= current_date) and (t.ends_on is null or t.ends_on >= current_date))::int as active_terms
    from own join brands b on b.id = own.brand_id
    left join product_line_members mem on mem.product_id = own.id
    group by b.id
    order by count(*) desc, b.name`);
  return res.rows;
}

export type LineTermsRow = {
  id: number;
  line_id: number | null;
  discount_percent: number | null;
  promo_buy_qty: number | null;
  promo_free_qty: number | null;
  starts_on: string | null;
  ends_on: string | null;
  depot: string | null;
  note: string | null;
  updated_at: string;
  updated_by_email: string | null;
  /** active: in effect today · future: starts later · past: ended. */
  state: "active" | "future" | "past";
};

export type LineWithProducts = {
  id: number | null;
  name: string;
  keywords: string[];
  margin_percent: number | null;
  terms: LineTermsRow[];
  products: (BoardRow & { manual_line: boolean })[];
};

export async function getBrandLines(brandSlug: string) {
  const db = getDb();
  const b = await db.execute<{ id: number; name: string; slug: string; margin_percent: number | null }>(
    sql`select b.id, b.name, b.slug, bp.margin_percent from brands b left join brand_pricing bp on bp.brand_id = b.id where b.slug = ${brandSlug}`,
  );
  const brand = b.rows[0];
  if (!brand) return null;
  const [lines, terms, board] = await Promise.all([
    db.execute<{ id: number; name: string; keywords: string[]; margin_percent: number | null }>(
      sql`select id, name, keywords, margin_percent from product_lines where brand_id = ${brand.id} order by name`,
    ),
    db.execute<LineTermsRow>(sql`
      select t.id, t.line_id, t.discount_percent, t.promo_buy_qty, t.promo_free_qty, t.starts_on::text, t.ends_on::text, t.depot, t.note,
        t.updated_at, u.email as updated_by_email,
        case when t.starts_on > current_date then 'future' when t.ends_on < current_date then 'past' else 'active' end as state
      from line_terms t left join users u on u.id = t.updated_by
      where t.brand_id = ${brand.id}
      order by (case when t.starts_on > current_date then 1 when t.ends_on < current_date then 2 else 0 end), t.starts_on desc nulls last, t.id desc`),
    getBoardRowsForBrand(brand.id),
  ]);
  const ids = board.rows.map((r) => r.product_id);
  const members = ids.length
    ? await db.execute<{ product_id: number; line_id: number | null; manual: boolean }>(
        sql`select product_id, line_id, manual from product_line_members where product_id in (${sql.join(ids.map((id) => sql`${id}`), sql`, `)})`,
      )
    : { rows: [] };
  const memberOf = new Map(members.rows.map((m) => [m.product_id, m]));

  const termsOf = (lineId: number | null) => terms.rows.filter((t) => t.line_id === lineId);
  const productsOf = (lineId: number | null) =>
    board.rows
      .filter((r) => (memberOf.get(r.product_id)?.line_id ?? null) === lineId)
      // The range comes from the membership table: the cost CTE only covers products with a purchase price.
      .map((r) => ({
        ...r,
        product_line_id: lineId,
        product_line_name: lineId === null ? null : (lines.rows.find((l) => l.id === lineId)?.name ?? null),
        manual_line: memberOf.get(r.product_id)?.manual ?? false,
      }));

  const result: LineWithProducts[] = lines.rows.map((l) => ({ ...l, terms: termsOf(l.id), products: productsOf(l.id) }));
  return {
    brand,
    rules: board.rules,
    minMargin: board.minMargin,
    brandTerms: termsOf(null),
    lines: result,
    unassigned: productsOf(null),
    productCount: board.rows.length,
  };
}
