import "./scripts/_env";
import { sql } from "drizzle-orm";
import { getDb, closeDb } from "./lib/db/client";
import { listShopProducts, closeShopDb } from "./lib/verapara/shop";
(async () => {
  const db = getDb();
  const shop = await listShopProducts();
  const withBc = shop.filter((p) => p.barcode && p.barcode.length >= 8);
  console.log("shop products", shop.length, "with barcode", withBc.length, "with sku", shop.filter((p) => p.sku).length, "with image", shop.filter((p) => p.imageUrl).length);
  console.log("samples", withBc.slice(0, 5).map((p) => [p.title, p.barcode, p.sku]));
  const sa = await db.execute<any>(sql`select count(*)::int n, count(gtin)::int gtin, count(*) filter (where code ~ '^[0-9]{8,14}$')::int numcode, count(image_url)::int img from supplier_items where status='active'`);
  console.log("SA", sa.rows[0]);
  // barcode hits: shop barcode = SA code or gtin
  const codes = new Map<string, any>();
  for (const r of (await db.execute<any>(sql`select id, code, gtin, title, product_id, match_status from supplier_items where status='active'`)).rows) {
    if (r.code) codes.set(r.code.replace(/^0+/, ""), r);
    if (r.gtin) codes.set(r.gtin.replace(/^0+/, ""), r);
  }
  const hits = withBc.filter((p) => codes.has(p.barcode!.replace(/^0+/, "")));
  console.log("shop barcode → SA hits", hits.length, hits.slice(0, 5).map((p) => [p.title, codes.get(p.barcode!.replace(/^0+/, "")).title]));
  // competitor gtins
  const g = await db.execute<any>(sql`select count(*)::int n, count(p.gtin)::int gtin from merchant_offers o join merchants m on m.id=o.merchant_id and m.is_own_store join products p on p.id=o.product_id where o.status='active'`);
  console.log("own products with canonical gtin", g.rows[0]);
  console.log((await db.execute<any>(sql`select image_url from supplier_items where image_url is not null limit 3`)).rows);
})().finally(async () => { await closeDb(); await closeShopDb(); });
