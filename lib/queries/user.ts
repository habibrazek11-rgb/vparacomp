import "server-only";
import { sql } from "drizzle-orm";
import { getDb } from "../db/client";
import type { ProductCardData } from "./catalog";

/** Per-user data: never cached across users. */

export async function getProductUserState(userId: number, productId: number) {
  const res = await getDb().execute<{ favorite: boolean; alert: number | null }>(sql`
    select exists (select 1 from favorites where user_id = ${userId} and product_id = ${productId}) as favorite,
      (select target_price_millimes from price_alerts where user_id = ${userId} and product_id = ${productId} and is_active) as alert`);
  return res.rows[0] ?? { favorite: false, alert: null };
}

export async function getFavorites(userId: number): Promise<ProductCardData[]> {
  const res = await getDb().execute<ProductCardData>(sql`
    select p.id, p.slug, p.name, b.name as brand_name, b.slug as brand_slug, p.image_url,
      p.min_price_millimes, p.max_price_millimes, p.offer_count, p.in_stock_offer_count,
      p.max_discount_percent, p.size_value, p.size_unit, p.price_updated_at,
      best.merchant_name as best_merchant, best.original_price as best_original_price
    from favorites f
    join products p on p.id = f.product_id
    left join brands b on b.id = p.brand_id
    left join lateral (
      select m.name as merchant_name, o.original_price_millimes as original_price
      from merchant_offers o join merchants m on m.id = o.merchant_id
      where o.product_id = p.id and o.status = 'active' and o.price_millimes is not null
      order by o.is_available desc, o.price_millimes asc limit 1
    ) best on true
    where f.user_id = ${userId}
    order by f.created_at desc
    limit 500`);
  return res.rows;
}

export type AlertRow = {
  product_id: number;
  slug: string;
  name: string;
  image_url: string | null;
  target_price_millimes: number;
  is_active: boolean;
  triggered_at: string | null;
  triggered_price_millimes: number | null;
  triggered_merchant: string | null;
  seen_at: string | null;
  current_min: number | null;
  in_stock_offer_count: number;
  created_at: string;
};

export async function getAlerts(userId: number): Promise<AlertRow[]> {
  const res = await getDb().execute<AlertRow>(sql`
    select a.product_id, p.slug, p.name, p.image_url, a.target_price_millimes, a.is_active, a.triggered_at,
      a.triggered_price_millimes, m.name as triggered_merchant, a.seen_at, p.min_price_millimes as current_min,
      p.in_stock_offer_count, a.created_at
    from price_alerts a
    join products p on p.id = a.product_id
    left join merchants m on m.id = a.triggered_merchant_id
    where a.user_id = ${userId}
    order by (a.triggered_at is not null and a.seen_at is null) desc, a.triggered_at desc nulls last, a.created_at desc
    limit 500`);
  return res.rows;
}

export async function countUnseenAlerts(userId: number): Promise<number> {
  const res = await getDb().execute<{ n: number }>(sql`
    select count(*)::int as n from price_alerts where user_id = ${userId} and triggered_at is not null and seen_at is null`);
  return res.rows[0]?.n ?? 0;
}
