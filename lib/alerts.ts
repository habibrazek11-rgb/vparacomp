import { sql } from "drizzle-orm";
import type { Database } from "./db/client";

/**
 * Trigger price alerts whose target is reached by an in-stock offer.
 * An alert fires again only if the price drops below the last triggered price.
 * Delivery is in-app (the "Alertes" page); e-mail requires an SMTP integration.
 */
export async function evaluatePriceAlerts(db: Database): Promise<number> {
  const res = await db.execute<{ id: number }>(sql`
    update price_alerts a set
      triggered_at = now(),
      triggered_price_millimes = p.min_price_millimes,
      triggered_merchant_id = (
        select o.merchant_id from merchant_offers o
        where o.product_id = p.id and o.is_available and o.status = 'active' and o.price_millimes is not null
        order by o.price_millimes limit 1),
      seen_at = null,
      updated_at = now()
    from products p
    where p.id = a.product_id and a.is_active
      and p.in_stock_offer_count > 0 and p.min_price_millimes <= a.target_price_millimes
      and (a.triggered_price_millimes is null or p.min_price_millimes < a.triggered_price_millimes)
    returning a.id`);
  return res.rows.length;
}
