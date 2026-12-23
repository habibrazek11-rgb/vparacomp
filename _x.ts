import "./scripts/_env";
import { sql } from "drizzle-orm";
import { getDb, closeDb } from "./lib/db/client";
import { scoreSupplierPair } from "./lib/suppliers/vera-resolve";
(async () => {
  const r = await getDb().execute<any>(sql`select p.name, b.name brand, (select b2.name from supplier_items si left join brands b2 on b2.id=si.brand_id where si.code='061ad') sa_brand from products p left join brands b on b.id=p.brand_id where p.id = (select product_id from merchant_offers where title ilike '%ARTHROGINE GEL CREME 50ML%' limit 1)`);
  const x = r.rows[0]; console.log(x);
  for (const t of [x.name, "ARTHROGINE GEL-CREME 50ML"]) console.log(t, scoreSupplierPair({ title: "ADOLOR CR GEL 50GR", brand: x.sa_brand }, { title: t, brand: x.brand }));
})().finally(closeDb);
