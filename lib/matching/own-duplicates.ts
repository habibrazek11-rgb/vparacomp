import { sql } from "drizzle-orm";
import type { Database } from "../db/client";
import { tokens } from "../text/normalize";
import { deriveAttributes } from "./attributes";
import { mergeProducts } from "./engine";
import { scoreMatch, type Comparable } from "./score";

/**
 * VeraPara products that no competitor sells are very often the *same* item
 * listed twice in the catalogue: the VeraPara title differs slightly from the
 * competitors' titles, so the offers ended up on two canonical products.
 *
 * This pass looks, for every VeraPara product without an in-stock competitor,
 * for a product of the same brand that the competitors do sell. Prices drive
 * real margins, so merging is deliberately strict:
 *
 *  - automatic merge only when there is no conflict (size, SPF, quantity,
 *    pack, bundle, shade, barcode, reference numbers), both sides carry the
 *    same brand and the same size, no store sells both products side by side
 *    (a store listing both means they are two distinct items), and either the
 *    names contain exactly the same words (score >= AUTO_SCORE) or a
 *    competitor sells the other product under exactly the VeraPara words,
 *    brand and size included (score >= LISTING_SCORE);
 *  - everything else that is plausible becomes a proposal on /admin/tarifs
 *    ("Fusionner" / "Différent"); a refused pair is never proposed again.
 */

const AUTO_SCORE = 0.9;
const LISTING_SCORE = 0.7;
const PROPOSE_SCORE = 0.5;
const MAX_PROPOSALS = 3;
const DB_SIMILARITY = 0.3;
const OTHER_BRAND_SIMILARITY = 0.5;
/** Lowest score accepted for any competitor listing of the other product, for an automatic merge. */
const HOMOGENEOUS_SCORE = 0.5;

interface Row {
  own_id: number;
  other_id: number;
  sim: number;
  shared_merchants: number;
  other_in_stock: number;
  own_name: string;
  other_name: string;
  /** The VeraPara listing title: compared as is, never the canonical product's name. */
  own_title: string;
  own_brand: string | null;
  other_brand: string | null;
  other_titles: string[] | null;
  [k: string]: unknown;
}

function comparable(r: Row, p: "own" | "other"): Comparable {
  const g = (k: string) => r[`${p}_${k}`] as never;
  return {
    normalizedTitle: g("normalized_name"),
    coreName: g("core_name"),
    sizeValue: g("size_value"),
    sizeUnit: g("size_unit"),
    unitCount: g("unit_count"),
    packMultiplier: g("pack_multiplier"),
    isBundle: g("is_bundle"),
    spf: g("spf"),
    shade: g("shade"),
    brandId: g("brand_id"),
    gtin: g("gtin"),
  };
}

export const sameWords = (a: string, b: string) => {
  const A = new Set(tokens(a));
  const B = new Set(tokens(b));
  return A.size > 0 && A.size === B.size && [...A].every((t) => B.has(t));
};

/**
 * Words that name a variant of a range. When one appears on one side only the
 * two names may be two different products (Biotaches invisible / teintée,
 * Dercos cheveux gras / secs, crème / gel, recharge…): never merged automatically.
 */
const VARIANT_WORDS = new Set(
  (
    "invisible teinte teintee tinted claire doree dore medium nude riche rich legere leger light gras grasse grasses " +
    "sec seche normale normaux mixte sensible recharge eco fluor fraicheur menthe nuit jour homme men femme woman " +
    "kids enfant bebe junior intense extra forte creme gel lait huile fluide fluid baume serum mousse masque spray stick " +
    "lotion emulsion brume eau savon pain poudre capsule gelule comprime sachet ampoule patch " +
    "grossesse allaitement conception baby blancheur blanchissant whitening fer eclaircissant eclaircissante rouge rose grenade bordeaux corail fraise framboise cerise vanille coco citron menthol noir blanc beige sable"
  ).split(" "),
);
/** Crude French stem: plural and feminine endings ("sensibles" = "sensible", "teintee" = "teinte"). */
const stem = (t: string) => t.replace(/[sx]$/, "").replace(/e{1,2}$/, "");
const VARIANT_STEMS = new Set([...VARIANT_WORDS].map(stem));

/** Variant words (as written) found in one name but not the other. */
export function variantDifference(a: string, b: string): string[] {
  const words = (s: string) => new Map(tokens(s).map((t) => [stem(t), t]));
  const A = words(a);
  const B = words(b);
  const onlyIn = (x: Map<string, string>, y: Map<string, string>) => [...x].filter(([k]) => !y.has(k) && VARIANT_STEMS.has(k)).map(([, w]) => w);
  return [...new Set([...onlyIn(A, B), ...onlyIn(B, A)])];
}

/**
 * Variant words whose absence is itself meaningful: leaving out "kids", "teintée", "nuit", "recharge" or a
 * colour usually names the other version of the product.
 */
const ABSENCE_MATTERS = new Set(
  (
    "kids enfant bebe baby junior pediatric pediatrics homme men femme woman teinte teintee tinted invisible recharge eco " +
    "nuit jour riche rich legere leger intense extra forte fer grossesse allaitement conception blancheur whitening " +
    "rouge rose grenade bordeaux corail fraise framboise cerise vanille coco citron menthol noir blanc beige sable doree dore claire medium nude"
  )
    .split(" ")
    .map((w) => w.replace(/[sx]$/, "").replace(/e{1,2}$/, "")),
);

/**
 * Lenient variant check: one name may omit a form or skin-type word ("Repair" / "Repair crème mains"),
 * but not a word whose absence matters, and the two names may not name two different forms or types
 * ("crème" / "gel", "gras" / "sec").
 */
const SYNONYMS: Record<string, string> = { woman: "femm", women: "femm", men: "homm", man: "homm", girl: "fill", boy: "garcon", kid: "enfant", baby: "beb", rich: "rich", light: "leg", tinted: "teint", night: "nuit", day: "jour", cream: "crem" };

export function variantConflict(a: string, b: string): string[] {
  const words = (s: string) => new Map(tokens(s).map((t) => [SYNONYMS[stem(t)] ?? stem(t), t]));
  const A = words(a);
  const B = words(b);
  const onlyA = [...A].filter(([k]) => !B.has(k) && VARIANT_STEMS.has(k));
  const onlyB = [...B].filter(([k]) => !A.has(k) && VARIANT_STEMS.has(k));
  const absent = [...onlyA, ...onlyB].filter(([k]) => ABSENCE_MATTERS.has(k)).map(([, w]) => w);
  if (absent.length) return absent;
  return onlyA.length && onlyB.length ? [...onlyA, ...onlyB].map(([, w]) => w) : [];
}

/** A competitor lists the other product under exactly the same words as VeraPara (brand and size included). */
const sameListing = (r: Row) => {
  const key = (t: string) => [...new Set(tokens(t))].sort().join(" ");
  const own = key(r.own_title);
  return (r.other_titles ?? []).some((t) => key(t) === own);
};

export interface OwnDuplicateReport {
  scanned: number;
  merged: { own: string; other: string; score: number }[];
  proposed: number;
}

/**
 * Brands are labelled inconsistently between stores ("ISDIN" / "Isdinceutics",
 * "La Roche-Posay" / "Anthelios", "Vital" / "Laboratoires Vital"). Two different
 * brand labels are accepted only when one of them is written in the other
 * product's name.
 */
export function brandRelation(ownBrand: string | null, ownName: string, otherBrand: string | null, otherName: string): "same" | "compatible" | "different" {
  const nb = (b: string) => tokens(b).join(" ");
  if (!ownBrand && !otherBrand) return "compatible";
  if (!ownBrand || !otherBrand) {
    // One side has no brand: the known brand (its first word at least) must be written in the other name.
    const [brand, name] = ownBrand ? [ownBrand, otherName] : [otherBrand!, ownName];
    const first = tokens(brand)[0];
    return first && ` ${tokens(name).join(" ")} `.includes(` ${first} `) ? "compatible" : "different";
  }
  const A = nb(ownBrand);
  const B = nb(otherBrand);
  if (A === B) return "same";
  const inName = (brand: string, name: string) => brand.length > 0 && ` ${tokens(name).join(" ")} `.includes(` ${brand} `);
  return inName(A, otherName) || inName(B, ownName) ? "compatible" : "different";
}

const NON_IDENTITY = (c: string) => !c.startsWith("références numériques") && c !== "marques différentes";

export async function findOwnDuplicates(
  db: Database,
  opts: { autoMerge?: boolean; dryRun?: boolean; log?: (m: string) => void } = {},
): Promise<OwnDuplicateReport> {
  const log = opts.log ?? (() => {});
  const cols = (a: string) =>
    ["normalized_name", "core_name", "size_value", "size_unit", "unit_count", "pack_multiplier", "is_bundle", "spf", "shade", "brand_id", "gtin"]
      .map((c) => `${a}.${c} as ${a === "p" ? "own" : "other"}_${c}`)
      .join(", ");

  const res = await db.execute<Row>(sql`
    with own_store as (select id from merchants where is_own_store),
    own as (
      select distinct o.product_id as id from merchant_offers o
      where o.merchant_id in (select id from own_store) and o.status = 'active' and o.product_id is not null
    ),
    lonely as (
      -- VeraPara products that no competitor has in stock.
      select p.*, b.name as own_brand,
        (select o.title from merchant_offers o
          where o.product_id = p.id and o.status = 'active' and o.merchant_id in (select id from own_store)
          order by o.is_available desc, o.id limit 1) as own_title
      from products p join own on own.id = p.id left join brands b on b.id = p.brand_id
      where p.merged_into_id is null
        and not exists (
          select 1 from merchant_offers o
          where o.product_id = p.id and o.status = 'active' and o.is_available
            and o.merchant_id not in (select id from own_store))
    )
    select p.id as own_id, p.own_title as own_name, p.own_title, p.own_brand, ${sql.raw(cols("p"))},
      (select array_agg(distinct o.title) from merchant_offers o
        where o.product_id = c.id and o.status = 'active' and o.merchant_id not in (select id from own_store)) as other_titles,
      c.id as other_id, c.name as other_name, c.other_brand, ${sql.raw(cols("c"))}, c.sim, c.other_in_stock,
      (select count(distinct a.merchant_id)::int from merchant_offers a join merchant_offers b on b.merchant_id = a.merchant_id
        where a.product_id = p.id and b.product_id = c.id and a.status = 'active' and b.status = 'active') as shared_merchants
    from lonely p
    cross join lateral (
      select q.*, qb.name as other_brand,
        greatest(similarity(q.core_name, p.core_name), similarity(q.normalized_name, lower(p.own_title))) as sim,
        q.in_stock_offer_count as other_in_stock
      from products q left join brands qb on qb.id = q.brand_id
      where q.id <> p.id and q.merged_into_id is null and q.offer_count > 0
        and q.id not in (select id from own)
        and (
          (q.brand_id = p.brand_id and greatest(similarity(q.core_name, p.core_name), similarity(q.normalized_name, lower(p.own_title))) >= ${DB_SIMILARITY})
          -- other brand label (or none): the full names must already be close.
          or (q.normalized_name % lower(p.own_title) and similarity(q.normalized_name, lower(p.own_title)) >= ${OTHER_BRAND_SIMILARITY})
        )
        and not exists (
          select 1 from own_duplicate_candidates d
          where d.own_product_id = p.id and d.other_product_id = q.id and d.status = 'rejected')
      order by sim desc
      limit 8
    ) c
    where p.own_title is not null`);

  const byOwn = new Map<number, Row[]>();
  for (const r of res.rows) byOwn.set(r.own_id, [...(byOwn.get(r.own_id) ?? []), r]);

  const report: OwnDuplicateReport = { scanned: byOwn.size, merged: [], proposed: 0 };
  const consumed = new Set<number>();
  const proposals: { own: number; other: number; score: number; reasons: string[] }[] = [];

  for (const [ownId, rows] of byOwn) {
    const scored = rows
      .map((r) => {
        const brand = brandRelation(r.own_brand, r.own_title, r.other_brand, r.other_name);
        if (brand === "different") return null;
        const base = comparable(r, "own");
        // Different labels for one brand: compare without the brand ids (otherwise a hard conflict).
        const ids = brand === "same" ? { own: base.brandId, other: comparable(r, "other").brandId } : { own: null, other: null };
        const own: Comparable = { ...deriveAttributes(r.own_title, r.own_brand), brandId: ids.own, gtin: base.gtin };
        const other: Comparable = { ...comparable(r, "other"), brandId: ids.other };
        const canonical = scoreMatch(other, own);
        // The canonical product must agree on size, SPF, pack, shade…; its stored name can be odd, so
        // the identity check and the score come from the closest competitor listing.
        if (canonical.conflicts.some(NON_IDENTITY)) return null;
        let best: { m: ReturnType<typeof scoreMatch>; core: string } | null = canonical.conflicts.length ? null : { m: canonical, core: other.coreName };
        // Every competitor listing grouped in the other product must fit too: one exact listing inside a
        // product that mixes several items (Stick Grenade among Stick Bordeaux) is not enough to merge.
        let worst = 1;
        const variants = new Set(variantDifference(own.coreName, other.coreName));
        for (const t of r.other_titles ?? []) {
          const a = deriveAttributes(t, r.other_brand);
          const m = scoreMatch({ ...a, brandId: ids.other, gtin: null }, own);
          worst = Math.min(worst, m.conflicts.length ? 0 : m.score);
          for (const v of variantDifference(own.coreName, a.coreName)) variants.add(v);
          if (!m.conflicts.length && (!best || m.score > best.m.score)) best = { m, core: a.coreName };
        }
        if (!best || best.m.score < PROPOSE_SCORE) return null;
        return { r, own, other, m: best.m, core: best.core, brand, variants: [...variants], worst };
      })
      .filter((x) => x !== null)
      .sort((a, b) => b.m.score - a.m.score || b.r.other_in_stock - a.r.other_in_stock);
    if (!scored.length) continue;

    const safe = scored.filter(
      (x) =>
        x.r.shared_merchants === 0 &&
        x.variants.length === 0 &&
        x.worst >= HOMOGENEOUS_SCORE &&
        ((x.brand === "same" && x.m.score >= AUTO_SCORE && sameWords(x.own.coreName, x.core)) || (x.m.score >= LISTING_SCORE && sameListing(x.r))) &&
        x.own.sizeValue !== null &&
        x.other.sizeValue !== null &&
        !x.m.reasons.includes("teinte précisée d'un seul côté") &&
        !consumed.has(x.r.other_id),
    );
    // Ambiguity guard: two different, equally safe partners means we let a human decide.
    if (opts.autoMerge && safe.length === 1) {
      const x = safe[0];
      consumed.add(x.r.other_id);
      report.merged.push({ own: x.r.own_name, other: x.r.other_name, score: x.m.score });
      log(`VeraPara « ${x.r.own_name} »  ←  « ${x.r.other_name} »  (${Math.round(x.m.score * 100)} %, ${x.r.other_in_stock} offre(s) en stock${x.brand === "same" ? "" : `, marques ${x.r.own_brand ?? "—"} / ${x.r.other_brand ?? "—"}`})`);
      if (!opts.dryRun) await mergeProducts(db, x.r.other_id, ownId, null);
      continue;
    }
    for (const x of scored.slice(0, MAX_PROPOSALS)) {
      if (consumed.has(x.r.other_id)) continue;
      const reasons = [...x.m.reasons];
      if (x.brand !== "same") reasons.push(`marques : ${x.r.own_brand ?? "—"} / ${x.r.other_brand ?? "—"}`);
      if (x.r.shared_merchants > 0) reasons.push(`vendus séparément par ${x.r.shared_merchants} site(s)`);
      if (x.variants.length) reasons.push(`variante à vérifier : ${x.variants.join(", ")}`);
      else if (!sameWords(x.own.coreName, x.core)) reasons.push("mots différents");
      proposals.push({ own: ownId, other: x.r.other_id, score: x.m.score, reasons });
    }
  }

  if (!opts.dryRun) {
    await db.transaction(async (tx) => {
      await tx.execute(sql`delete from own_duplicate_candidates where status = 'pending'`);
      for (const p of proposals) {
        await tx.execute(sql`
          insert into own_duplicate_candidates (own_product_id, other_product_id, score, reasons)
          values (${p.own}, ${p.other}, ${p.score}, ${JSON.stringify(p.reasons)}::jsonb)
          on conflict (own_product_id, other_product_id) do nothing`);
      }
    });
  }
  report.proposed = proposals.length;
  return report;
}

export async function mergeOwnDuplicate(db: Database, candidateId: number, reviewerId: number) {
  const res = await db.execute<{ own_product_id: number; other_product_id: number }>(
    sql`select own_product_id, other_product_id from own_duplicate_candidates where id = ${candidateId} and status = 'pending'`,
  );
  const c = res.rows[0];
  if (!c) throw new Error("Proposition introuvable ou déjà traitée");
  await mergeProducts(db, c.other_product_id, c.own_product_id, reviewerId);
  await db.execute(sql`delete from own_duplicate_candidates where own_product_id = ${c.own_product_id} and status = 'pending'`);
}

export async function rejectOwnDuplicate(db: Database, candidateId: number, reviewerId: number) {
  await db.execute(sql`
    update own_duplicate_candidates set status = 'rejected', reviewed_by = ${reviewerId}, updated_at = now()
    where id = ${candidateId} and status = 'pending'`);
}
