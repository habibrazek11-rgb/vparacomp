import { sql } from "drizzle-orm";
import type { Database } from "../db/client";
import { lineKey, lineName, matchLine, normalizeKeyword } from "./lines";

/**
 * Ranges ("gammes") of the brands VeraPara sells, stored in product_lines,
 * and the range of each VeraPara product in product_line_members.
 *
 * - detectLines proposes ranges from titles (a word shared by at least two
 *   products of the brand) and never touches ranges that already exist;
 * - assignLines puts every VeraPara product in the range whose keyword its
 *   title contains. Choices made by an admin (`manual`) are always kept.
 */

type OwnProduct = { product_id: number; brand_id: number; brand: string; aliases: string[] | null; titles: string[] };

async function ownProducts(db: Database, brandId?: number): Promise<OwnProduct[]> {
  const res = await db.execute<OwnProduct>(sql`
    select p.id as product_id, p.brand_id, b.name as brand, b.aliases,
      array_remove(array_agg(distinct o.title) || array[p.name], null) as titles
    from merchant_offers o
    join merchants m on m.id = o.merchant_id and m.is_own_store
    join products p on p.id = o.product_id and p.merged_into_id is null
    join brands b on b.id = p.brand_id
    where o.status = 'active' ${brandId ? sql`and p.brand_id = ${brandId}` : sql``}
    group by p.id, b.id`);
  return res.rows;
}

const brandNames = (p: OwnProduct) => [p.brand, ...(p.aliases ?? [])];

/** Create the ranges found in titles (two products or more). Returns the number created. */
export async function detectLines(db: Database, opts: { brandId?: number } = {}): Promise<number> {
  const products = await ownProducts(db, opts.brandId);
  const existing = await db.execute<{ brand_id: number; name: string; keywords: string[] }>(
    sql`select brand_id, name, keywords from product_lines ${opts.brandId ? sql`where brand_id = ${opts.brandId}` : sql``}`,
  );
  const known = new Set(existing.rows.flatMap((l) => [`${l.brand_id}|${l.name.toLowerCase()}`, ...l.keywords.map((k) => `${l.brand_id}|${normalizeKeyword(k)}`)]));
  const counts = new Map<string, { brandId: number; key: string; n: number }>();
  for (const p of products) {
    // The shop title first: it is the one VeraPara wrote.
    const key = p.titles.map((t) => lineKey(t, brandNames(p))).find(Boolean);
    if (!key) continue;
    const id = `${p.brand_id}|${key}`;
    const c = counts.get(id) ?? { brandId: p.brand_id, key, n: 0 };
    c.n++;
    counts.set(id, c);
  }
  let created = 0;
  for (const c of counts.values()) {
    if (c.n < 2 || known.has(`${c.brandId}|${c.key}`) || known.has(`${c.brandId}|${lineName(c.key).toLowerCase()}`)) continue;
    const r = await db.execute(sql`
      insert into product_lines (brand_id, name, keywords) values (${c.brandId}, ${lineName(c.key)}, array[${c.key}]::text[])
      on conflict (brand_id, name) do nothing`);
    created += r.rowCount ?? 0;
  }
  return created;
}

/** Put each VeraPara product (not set by hand) in its range. Returns the number placed automatically. */
export async function assignLines(db: Database, opts: { brandId?: number } = {}): Promise<number> {
  const [products, lines, manual] = await Promise.all([
    ownProducts(db, opts.brandId),
    db.execute<{ id: number; brand_id: number; keywords: string[] }>(
      sql`select id, brand_id, keywords from product_lines ${opts.brandId ? sql`where brand_id = ${opts.brandId}` : sql``}`,
    ),
    db.execute<{ product_id: number }>(sql`select product_id from product_line_members where manual`),
  ]);
  const byBrand = new Map<number, { id: number; keywords: string[] }[]>();
  for (const l of lines.rows) byBrand.set(l.brand_id, [...(byBrand.get(l.brand_id) ?? []), l]);
  const fixed = new Set(manual.rows.map((r) => r.product_id));

  const set: { productId: number; lineId: number }[] = [];
  const clear: number[] = [];
  for (const p of products) {
    if (fixed.has(p.product_id)) continue;
    const line = matchLine(p.titles, byBrand.get(p.brand_id) ?? [], brandNames(p));
    if (line) set.push({ productId: p.product_id, lineId: line.id });
    else clear.push(p.product_id);
  }
  await db.transaction(async (tx) => {
    for (let i = 0; i < set.length; i += 500) {
      const chunk = set.slice(i, i + 500);
      await tx.execute(sql`
        insert into product_line_members (product_id, line_id, manual, updated_at)
        select * from unnest(${sql.raw(`array[${chunk.map((c) => c.productId).join(",")}]::int[]`)},
          ${sql.raw(`array[${chunk.map((c) => c.lineId).join(",")}]::int[]`)}) as x(product_id, line_id), (select false, now()) y
        on conflict (product_id) do update set line_id = excluded.line_id, updated_at = now()
        where product_line_members.line_id is distinct from excluded.line_id and not product_line_members.manual`);
    }
    if (clear.length) {
      await tx.execute(sql`delete from product_line_members where not manual and product_id in (${sql.join(clear.map((id) => sql`${id}`), sql`, `)})`);
    }
  });
  return set.length;
}

/** Detect new ranges, then assign products. */
export async function refreshLines(db: Database, opts: { brandId?: number } = {}) {
  const created = await detectLines(db, opts);
  const assigned = await assignLines(db, opts);
  return { created, assigned };
}
