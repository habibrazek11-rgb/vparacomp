import { sql } from "drizzle-orm";
import type { Database } from "../db/client";
import { tokens } from "../text/normalize";
import { deriveAttributes } from "./attributes";
import { containedWords } from "./auto-review";
import { mergeProducts } from "./engine";
import { brandRelation, sameWords, variantConflict, variantDifference } from "./own-duplicates";
import { scoreMatch, type Comparable } from "./score";

/**
 * "Are these two catalogue products the same item?" for the duplicate lists
 * (Tarifs › Doublon à vérifier, and /admin/doublons). A pair is merged
 * automatically only when every check passes:
 *
 *  - brands compatible (same, or one written in the other's name);
 *  - no store sells both (a store listing both means two items);
 *  - no barcode disagreement between any two listings that carry one;
 *  - size known on both sides and equal, or absent on both;
 *  - every listing of one product against every listing of the other: no
 *    conflict (size, SPF, quantity, pack, gift set, shade, reference numbers),
 *    no variant word on one side only (invisible / teintée, gras / sec, crème /
 *    gel, nuit / jour, baby, colours…), and a score of at least WORST_SCORE;
 *  - prices close: medians within PRICE_TOLERANCE;
 *  - name evidence on the closest listings: same barcode, same words, the same
 *    name plus one or two words (shorter name of 3 words or more, prices within
 *    15 %), or a score of at least STRONG_SCORE.
 */

const WORST_SCORE = 0.45;
const STRONG_SCORE = 0.85;
const GTIN_SCORE = 0.6;
const PRICE_TOLERANCE = 0.25;
const CONTAINED_PRICE_TOLERANCE = 0.15;
const DEVICE =
  /\b(taille|size|attelle|orthese|genouill|chevill|ceinture|contention|talonnette|semelle|tire[- ]?lait|tensiom|thermom|glucom|aspirateur|nebuli|inhalateur|balle|ballon|coussin|biberon|sucette|tetine|brosse a dents electrique|pese|balance)/i;

/** Every number written in a title except sizes and SPF ("boîte de 4", "B6", "N°2", "400"). */
export function titleNumbers(title: string): Set<string> {
  const t = title
    .toLowerCase()
    .replace(/\bspf\s*\d+\s*\+?/g, " ")
    .replace(/\d+(?:[.,]\d+)?\s*(?:ml|g|gr|grs|mg|l|cl|kg|oz)\b/g, " ");
  return new Set((t.match(/\d+(?:[.,]\d+)?/g) ?? []).map((n) => n.replace(",", ".")));
}

export type ProductSide = {
  id: number;
  name: string;
  brand: string | null;
  gtin: string | null;
  attrs: Comparable;
  titles: string[];
  gtins: string[];
  merchants: number[];
  median: number | null;
  own: boolean;
};

export async function loadSides(db: Database, ids: number[]): Promise<Map<number, ProductSide>> {
  const out = new Map<number, ProductSide>();
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    const res = await db.execute<{
      id: number;
      name: string;
      brand: string | null;
      gtin: string | null;
      normalized_name: string;
      core_name: string;
      size_value: number | null;
      size_unit: string | null;
      unit_count: number | null;
      pack_multiplier: number;
      is_bundle: boolean;
      spf: string | null;
      shade: string | null;
      titles: string[] | null;
      gtins: string[] | null;
      merchants: number[] | null;
      median: number | null;
      own: boolean;
    }>(sql`
      select p.id, p.name, b.name as brand, p.gtin, p.normalized_name, p.core_name, p.size_value, p.size_unit, p.unit_count,
        p.pack_multiplier, p.is_bundle, p.spf, p.shade,
        array_agg(distinct o.title) filter (where o.id is not null) as titles,
        array_agg(distinct o.gtin) filter (where o.gtin is not null) as gtins,
        array_agg(distinct o.merchant_id) filter (where o.id is not null) as merchants,
        (percentile_cont(0.5) within group (order by o.price_millimes) filter (where o.price_millimes is not null))::int as median,
        bool_or(coalesce(m.is_own_store, false)) as own
      from products p
      left join brands b on b.id = p.brand_id
      left join merchant_offers o on o.product_id = p.id and o.status = 'active'
      left join merchants m on m.id = o.merchant_id
      where p.id in (${sql.join(chunk.map((x) => sql`${x}`), sql`, `)}) and p.merged_into_id is null
      group by p.id, b.name`);
    for (const r of res.rows) {
      out.set(r.id, {
        id: r.id,
        name: r.name,
        brand: r.brand,
        gtin: r.gtin,
        attrs: {
          normalizedTitle: r.normalized_name,
          coreName: r.core_name,
          sizeValue: r.size_value,
          sizeUnit: r.size_unit,
          unitCount: r.unit_count,
          packMultiplier: r.pack_multiplier,
          isBundle: r.is_bundle,
          spf: r.spf,
          shade: r.shade,
          brandId: 1,
          gtin: null,
        },
        titles: r.titles ?? [],
        gtins: r.gtins ?? [],
        merchants: r.merchants ?? [],
        median: r.median,
        own: r.own,
      });
    }
  }
  return out;
}

/**
 * relaxed (VeraPara close-out): size may be written on one side only, prices within 40 %, names within
 * the same words / one or two words more / 80 % similarity; the hard differences are still refused.
 */
export function sameProduct(a: ProductSide, b: ProductSide, relaxed = false): { ok: boolean; why: string } {
  const P = relaxed ? 0.4 : PRICE_TOLERANCE;
  const WORST = relaxed ? 0.35 : WORST_SCORE;
  const STRONG = relaxed ? 0.8 : STRONG_SCORE;
  const MIN_WORDS = relaxed ? 2 : 3;
  const CONTAINED_P = relaxed ? 0.4 : CONTAINED_PRICE_TOLERANCE;
  const no = (why: string) => ({ ok: false, why });
  if (brandRelation(a.brand, a.name, b.brand, b.name) === "different") return no("marques différentes");
  if (a.merchants.some((m) => b.merchants.includes(m))) return no("un site vend les deux");
  if (a.own && b.own) return no("deux fiches VeraPara");
  const ga = new Set([...a.gtins, ...(a.gtin ? [a.gtin] : [])]);
  const gb = new Set([...b.gtins, ...(b.gtin ? [b.gtin] : [])]);
  const sharedGtin = [...ga].some((g) => gb.has(g));
  if (ga.size && gb.size && !sharedGtin) return no("codes-barres différents");
  if (!relaxed && (a.attrs.sizeValue === null) !== (b.attrs.sizeValue === null)) return no("contenance absente d'un côté");
  if (a.median && b.median && Math.abs(a.median - b.median) / Math.min(a.median, b.median) > (sharedGtin ? Math.max(P, 0.6) : P))
    return no(`écart de prix ${Math.round((Math.abs(a.median - b.median) / Math.min(a.median, b.median)) * 100)} %`);

  const side = (s: ProductSide) => [
    { core: s.attrs.coreName, c: s.attrs },
    ...s.titles.map((t) => {
      const d = deriveAttributes(t, s.brand);
      return { core: d.coreName, c: { ...d, brandId: 1, gtin: null } as Comparable };
    }),
  ];
  const A = side(a);
  const B = side(b);
  const canon = scoreMatch(a.attrs, b.attrs);
  if (canon.conflicts.length) return no(canon.conflicts[0]);
  let best = 0;
  let words = false;
  let contained = false;
  for (const x of A) {
    for (const y of B) {
      const m = scoreMatch(x.c, y.c);
      // Reference numbers are often written differently (TB30 / TB 30 handled; "N°2", "3 en 1"…): tolerated if
      // the canonical products agree on them, everything else must agree listing by listing.
      const conflicts = m.conflicts.filter((c) => !c.startsWith("références numériques"));
      if (conflicts.length) return no(`fiches incompatibles : ${conflicts[0]}`);
      // …but two listings that both write numbers must agree (one may only omit some): "boîte de 4" ≠ "boîte de 6".
      const na = titleNumbers(x.c.normalizedTitle);
      const nb = titleNumbers(y.c.normalizedTitle);
      if (na.size && nb.size && ![...na].every((n) => nb.has(n)) && ![...nb].every((n) => na.has(n)))
        return no(`références numériques différentes (${[...na].join(",")} / ${[...nb].join(",")})`);
      const v = relaxed ? variantConflict(x.core, y.core) : variantDifference(x.core, y.core);
      if (v.length) return no(`variante : ${v.join(", ")}`);
      if (m.reasons.includes("teinte précisée d'un seul côté")) return no("teinte précisée d'un seul côté");
      if (m.score < WORST) return no(`noms trop différents (${Math.round(m.score * 100)} %)`);
      best = Math.max(best, m.score);
      if (sameWords(x.core, y.core)) words = true;
      if (containedWords(x.core, y.core) && Math.min(new Set(tokens(x.core)).size, new Set(tokens(y.core)).size) >= MIN_WORDS) contained = true;
    }
  }
  if (sharedGtin && best >= (relaxed ? 0.5 : GTIN_SCORE)) return { ok: true, why: `même code-barres, ${Math.round(best * 100)} %` };
  if (words) return { ok: true, why: "mêmes mots" };
  // Devices and sized items: one extra word is a model or a size. Barcode or identical words only.
  if ([a.name, b.name, ...a.titles, ...b.titles].some((t) => DEVICE.test(t))) return no("appareil ou taille : mots non identiques");
  // Extra words can be a model or a body part ("attelle pouce" / "attelle poignet pouce"): only with very close prices.
  const closePrices = !a.median || !b.median || Math.abs(a.median - b.median) / Math.min(a.median, b.median) <= CONTAINED_P;
  if (contained && closePrices) return { ok: true, why: "même nom + 1 ou 2 mots, prix proches" };
  if (best >= STRONG) return { ok: true, why: `similarité ${Math.round(best * 100)} %` };
  return no(`noms trop différents (${Math.round(best * 100)} %)`);
}

/** Merge a list of pairs; keeps the VeraPara product (or the one with more offers) and skips pairs already consumed. */
export async function mergePairs(
  db: Database,
  pairs: { a: number; b: number; target?: number }[],
  opts: { dryRun?: boolean; log?: (m: string) => void; reviewerId?: number | null; stats?: Map<string, number> } = {},
): Promise<{ merged: number; examined: number }> {
  const ids = [...new Set(pairs.flatMap((p) => [p.a, p.b]))];
  const sides = await loadSides(db, ids);
  const gone = new Set<number>();
  let merged = 0;
  for (const p of pairs) {
    if (gone.has(p.a) || gone.has(p.b)) continue;
    const a = sides.get(p.a);
    const b = sides.get(p.b);
    if (!a || !b) continue;
    const d = sameProduct(a, b);
    const key = d.ok ? "fusion" : d.why.replace(/[\d.,]+/g, "N").replace(/\(.*$/, "").replace(/:.*$/, "").trim();
    opts.stats?.set(key, (opts.stats.get(key) ?? 0) + 1);
    if (!d.ok) continue;
    const target = p.target ?? (a.own ? a.id : b.own ? b.id : a.titles.length >= b.titles.length ? a.id : b.id);
    const source = target === a.id ? b : a;
    const keep = target === a.id ? a : b;
    opts.log?.(`« ${source.name} »  →  « ${keep.name} »  (${d.why})`);
    gone.add(source.id);
    merged++;
    if (!opts.dryRun) {
      await mergeProducts(db, source.id, keep.id, opts.reviewerId ?? null);
      // The kept product now carries both sets of listings for later pairs.
      keep.titles = [...new Set([...keep.titles, ...source.titles])];
      keep.gtins = [...new Set([...keep.gtins, ...source.gtins])];
      keep.merchants = [...new Set([...keep.merchants, ...source.merchants])];
      keep.own = keep.own || source.own;
    }
  }
  return { merged, examined: pairs.length };
}

/**
 * VeraPara close-out of Tarifs › « Doublon à vérifier »: for each VeraPara product, merge the one
 * proposal that passes the relaxed check (if exactly one does), refuse all the others.
 */
export async function closeOutOwnDuplicates(
  db: Database,
  opts: { dryRun?: boolean; log?: (m: string) => void; reviewerId?: number | null } = {},
): Promise<{ examined: number; merged: number; refused: number }> {
  const res = await db.execute<{ id: number; own_product_id: number; other_product_id: number }>(
    sql`select id, own_product_id, other_product_id from own_duplicate_candidates where status = 'pending' order by score desc`,
  );
  const sides = await loadSides(db, [...new Set(res.rows.flatMap((r) => [r.own_product_id, r.other_product_id]))]);
  const byOwn = new Map<number, typeof res.rows>();
  for (const r of res.rows) byOwn.set(r.own_product_id, [...(byOwn.get(r.own_product_id) ?? []), r]);
  const used = new Set<number>();
  let merged = 0;
  let refused = 0;
  for (const [ownId, list] of byOwn) {
    const own = sides.get(ownId);
    const decisions = list.map((r) => {
      const other = sides.get(r.other_product_id);
      const d = own && other && !used.has(r.other_product_id) ? sameProduct(own, other, true) : { ok: false, why: "produit déjà fusionné" };
      return { r, other, d };
    });
    const ok = decisions.filter((x) => x.d.ok);
    const chosen = ok.length === 1 ? ok[0] : null;
    for (const x of decisions) {
      const merge = x === chosen;
      opts.log?.(`${merge ? "FUSION " : "REFUS  "} ${own?.name ?? ownId}  ←  ${x.other?.name ?? x.r.other_product_id}  (${merge || !x.d.ok ? x.d.why : "plusieurs produits possibles"})`);
      if (merge) {
        merged++;
        used.add(x.r.other_product_id);
        if (!opts.dryRun) await mergeProducts(db, x.r.other_product_id, ownId, opts.reviewerId ?? null);
      } else {
        refused++;
        if (!opts.dryRun)
          await db.execute(sql`update own_duplicate_candidates set status = 'rejected', reviewed_by = ${opts.reviewerId ?? null}, updated_at = now() where id = ${x.r.id} and status = 'pending'`);
      }
    }
  }
  return { examined: res.rows.length, merged, refused };
}

/**
 * VeraPara close-out of /admin/doublons: each pair involving a VeraPara product is merged when the
 * relaxed check passes (the VeraPara product is kept), otherwise marked as two different products.
 */
export async function closeOutCatalogPairs(
  db: Database,
  pairs: { a: number; b: number }[],
  opts: { dryRun?: boolean; log?: (m: string) => void; reviewerId?: number | null } = {},
): Promise<{ examined: number; merged: number; dismissed: number }> {
  const sides = await loadSides(db, [...new Set(pairs.flatMap((p) => [p.a, p.b]))]);
  const gone = new Set<number>();
  const dismiss: string[] = [];
  let merged = 0;
  for (const p of pairs) {
    if (gone.has(p.a) || gone.has(p.b)) continue;
    const a = sides.get(p.a);
    const b = sides.get(p.b);
    if (!a || !b) continue;
    const d = sameProduct(a, b, true);
    if (!d.ok) {
      opts.log?.(`DIFFÉRENTS  ${a.name}  /  ${b.name}  (${d.why})`);
      dismiss.push(`${Math.min(a.id, b.id)}-${Math.max(a.id, b.id)}`);
      continue;
    }
    const keep = a.own ? a : b.own ? b : a.titles.length >= b.titles.length ? a : b;
    const drop = keep === a ? b : a;
    opts.log?.(`FUSION      ${drop.name}  →  ${keep.name}  (${d.why})`);
    gone.add(drop.id);
    merged++;
    if (!opts.dryRun) {
      await mergeProducts(db, drop.id, keep.id, opts.reviewerId ?? null);
      keep.titles = [...new Set([...keep.titles, ...drop.titles])];
      keep.gtins = [...new Set([...keep.gtins, ...drop.gtins])];
      keep.merchants = [...new Set([...keep.merchants, ...drop.merchants])];
      keep.own = keep.own || drop.own;
    }
  }
  if (!opts.dryRun && dismiss.length) {
    await db.execute(sql`
      insert into settings (key, value, description) values ('duplicates.dismissed', ${JSON.stringify(dismiss)}::jsonb, 'Paires de produits marquées comme distinctes')
      on conflict (key) do update set value = (
        select coalesce(jsonb_agg(v), '[]'::jsonb) from (
          select v from jsonb_array_elements_text(
            case when jsonb_typeof(settings.value) = 'array' then settings.value else '[]'::jsonb end || ${JSON.stringify(dismiss)}::jsonb
          ) with ordinality as t(v, n)
          group by v order by max(n) desc limit 20000
        ) s
      ), updated_at = now()`);
  }
  return { examined: pairs.length, merged, dismissed: dismiss.length };
}
