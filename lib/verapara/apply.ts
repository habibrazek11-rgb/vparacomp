import { and, eq, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { merchantOffers, ownPriceChanges, priceHistory } from "../db/schema";
import { refreshProductAggregates } from "../matching/engine";
import { discountPercent, formatTnd } from "../money";
import { costCtes } from "./cost-sql";
import { getShopProduct, setShopPrice } from "./shop";

/**
 * Write a selling price to the VeraPara shop, then mirror it in vparacomp
 * (offer, price history, change log). Called by the admin server actions in
 * lib/actions/pricing.ts, which check the role first.
 *
 * Guards (skipped for an undo, which restores the previous price as it was):
 * - never below the supplier purchase cost;
 * - more than ±50 % in one step only when the admin confirmed that change
 *   explicitly (`confirmLargeStep`), and a large drop only if the purchase cost is known.
 * Always: refused while a shop promotion is live, and refused if the shop price
 * changed since the last sync (optimistic check in setShopPrice).
 */
const MAX_STEP = 0.5;

type Target = {
  offer_id: number;
  external_id: string | null;
  own_price: number;
  original_price: number | null;
  name: string;
  cost: number | null;
  market_min: number | null;
  pending_duplicates: number;
};

async function loadTarget(productId: number): Promise<Target> {
  const res = await getDb().execute<Target>(sql`
    with tgt as (select ${productId}::int as product_id), ${costCtes(sql`select product_id from tgt`)}
    select o.id as offer_id, o.external_id, o.price_millimes as own_price, o.original_price_millimes as original_price, p.name,
      (select cost from cost where cost.product_id = p.id) as cost,
      (select min(c.price_millimes) from merchant_offers c join merchants cm on cm.id = c.merchant_id
        where c.product_id = p.id and not cm.is_own_store and cm.is_active and c.status = 'active' and c.is_available)::int as market_min,
      (select count(*) from own_duplicate_candidates d where d.own_product_id = p.id and d.status = 'pending')::int as pending_duplicates
    from merchant_offers o
    join merchants m on m.id = o.merchant_id and m.is_own_store
    join products p on p.id = o.product_id
    where o.product_id = ${productId} and o.status = 'active' and o.price_millimes is not null
    order by o.is_available desc, o.price_millimes asc
    limit 1`);
  const t = res.rows[0];
  if (!t) throw new Error("Ce produit n’est pas vendu par VeraPara.");
  if (!t.external_id) throw new Error("Identifiant boutique inconnu pour ce produit : resynchronisez VeraPara.");
  return t;
}

/** Write one price; shared by apply, bulk apply and revert. Returns a log line. */
export async function writePrice(
  userId: number,
  productId: number,
  newPrice: number,
  source: "suggestion" | "manual" | "revert",
  revertsId?: number,
  confirmLargeStep = false,
): Promise<string> {
  const t = await loadTarget(productId);
  const old = t.own_price;
  if (newPrice === old) return `${t.name} : prix inchangé (${formatTnd(old)}).`;
  // An undo restores the previous price as it was, so these two guards do not apply to it.
  if (source !== "revert" && t.cost !== null && newPrice < t.cost) {
    throw new Error(`${t.name} : ${formatTnd(newPrice)} est sous le coût d’achat (${formatTnd(t.cost)}).`);
  }
  // A proposal computed without any competitor price while a "same product?" check is pending is not trustworthy.
  if (source === "suggestion" && t.market_min === null && t.pending_duplicates > 0) {
    throw new Error(`${t.name} : vérifiez d’abord le doublon proposé (prix des concurrents pas encore rattachés).`);
  }
  if (source !== "revert" && Math.abs(newPrice - old) / old > MAX_STEP) {
    const change = `${formatTnd(old)} → ${formatTnd(newPrice)}`;
    if (!confirmLargeStep) {
      throw new Error(`${t.name} : variation supérieure à 50 % (${change}), à confirmer explicitement.`);
    }
    // A large drop can only be checked against the margin when the purchase cost is known.
    if (newPrice < old && t.cost === null) {
      throw new Error(`${t.name} : baisse supérieure à 50 % (${change}) sans prix d’achat connu. Renseignez d’abord le prix d’achat.`);
    }
  }

  const shop = await getShopProduct(t.external_id!);
  if (!shop) throw new Error(`${t.name} : introuvable dans la boutique VeraPara.`);
  if (shop.promoPercent) {
    throw new Error(`${t.name} : promotion −${shop.promoPercent} % en cours dans la boutique. Changez le prix après la promotion.`);
  }
  // vparacomp's view must match the shop, otherwise someone changed it meanwhile.
  await setShopPrice(shop.id, old, newPrice).catch((e: Error) => {
    throw new Error(`${t.name} : ${e.message}`);
  });

  const db = getDb();
  const now = new Date();
  await db.transaction(async (tx) => {
    await tx
      .update(merchantOffers)
      .set({
        priceMillimes: newPrice,
        discountPercent: discountPercent(newPrice, t.original_price),
        lastChangedAt: now,
        updatedAt: now,
      })
      .where(eq(merchantOffers.id, t.offer_id));
    const [own] = await tx
      .select({ merchantId: merchantOffers.merchantId, isAvailable: merchantOffers.isAvailable })
      .from(merchantOffers)
      .where(eq(merchantOffers.id, t.offer_id));
    await tx.insert(priceHistory).values({
      offerId: t.offer_id,
      productId,
      merchantId: own.merchantId,
      priceMillimes: newPrice,
      originalPriceMillimes: t.original_price,
      isAvailable: own.isAvailable,
      recordedAt: now,
    });
    if (revertsId) {
      await tx
        .update(ownPriceChanges)
        .set({ status: "reverted", revertedAt: now })
        .where(and(eq(ownPriceChanges.id, revertsId), eq(ownPriceChanges.status, "applied")));
    }
    await tx.insert(ownPriceChanges).values({
      productId,
      offerId: t.offer_id,
      shopProductId: shop.id,
      productName: t.name,
      oldPriceMillimes: old,
      newPriceMillimes: newPrice,
      costMillimes: t.cost,
      marketMinMillimes: t.market_min,
      source,
      status: source === "revert" ? "reverted" : "applied",
      revertsId: revertsId ?? null,
      userId,
      createdAt: now,
    });
  });
  await refreshProductAggregates(db, [productId]);
  return `${t.name} : ${formatTnd(old)} → ${formatTnd(newPrice)}`;
}
