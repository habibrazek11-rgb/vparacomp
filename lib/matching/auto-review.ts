import { sql } from "drizzle-orm";
import type { Database } from "../db/client";
import { tokens } from "../text/normalize";
import { deriveAttributes } from "./attributes";
import { approveCandidate, rejectCandidate } from "./engine";
import { titleNumbers } from "./product-merge";
import { brandRelation, sameWords, variantConflict, variantDifference } from "./own-duplicates";
import { scoreMatch, type Comparable } from "./score";

/**
 * Validate the obvious "same product?" proposals so the review queue keeps only
 * real doubts. A proposal is approved automatically when ALL of these hold:
 *
 *  - no conflict (size, SPF, quantity, pack,
 *    bundle, shade, reference numbers), compatible brands, size known on both
 *    sides, no shade on one side only, no variant word on one side only
 *    (invisible / teintée, gras / sec, crème / gel, nuit / jour, colours…)
 *    against the product name and every listing already in it, and either a
 *    score >= AUTO_SCORE, exactly the same words as one of those listings, the
 *    same words plus one or two (score >= CONTAINED_SCORE, price within 20 %), or
 *    the same barcode with a score >= GTIN_SCORE (barcodes alone are not
 *    trusted: stores reuse wrong ones);
 *  - the price is close to the product's price (within PRICE_TOLERANCE of the
 *    median of its offers): a big price gap usually means another size or pack;
 *  - the store does not already sell that product under another listing;
 *  - it is the only proposal for this offer that qualifies.
 *
 * A proposal whose offer and product are plain items with clearly different
 * sizes in the same unit is refused automatically: the offer
 * simply stays a separate product. Everything else stays in
 * /admin/correspondances for a human decision.
 */

const AUTO_SCORE = 0.85;
/**
 * A difference robust enough to refuse a proposal without a human: same unit and
 * sizes 10 % apart or more (30 ml / 50 ml), on two plain products. Gift sets,
 * packs and multi-item titles ("+", "offert", "2x15ml") are left to a human: the
 * size read may be another item's. SPF, pack, quantity and g/ml differences too:
 * titles are often parsed wrongly there ("Extrême 90 SPF50+", "3x Effect", "B12").
 */
function provenDifferent(a: Comparable, b: Comparable, titles: string[]): string | null {
  const plain = (x: Comparable) => !x.isBundle && x.packMultiplier === 1;
  if (!plain(a) || !plain(b) || titles.some((t) => /\+|offert|coffret|trousse|\d\s*x\s*\d|\bx\s?\d|\blot\b|pack/i.test(t))) return null;
  if (a.sizeValue && b.sizeValue && a.sizeUnit && a.sizeUnit === b.sizeUnit) {
    const gap = Math.abs(a.sizeValue - b.sizeValue) / Math.max(a.sizeValue, b.sizeValue);
    if (gap >= 0.1) return `contenances différentes (${a.sizeValue}${a.sizeUnit} / ${b.sizeValue}${b.sizeUnit})`;
  }
  return null;
}
const HOMOGENEOUS_SCORE = 0.5;
const GTIN_SCORE = 0.7;
/** One name = the other plus at most MAX_EXTRA_WORDS words ("lait hydratant" / "lait hydratant flacon"). */
const MAX_EXTRA_WORDS = 2;
const CONTAINED_SCORE = 0.6;
const CONTAINED_PRICE_TOLERANCE = 0.2;

/** Crude French stem: plural and feminine endings. */
const stem = (t: string) => t.replace(/[sx]$/, "").replace(/e{1,2}$/, "");

/**
 * Number of extra words when every word of the shorter name is in the longer one
 * (plural/feminine ignored), else 0. The shorter name needs 2 words or more:
 * "shampooing" alone says too little to be compared this way.
 */
export function containedWords(a: string, b: string): number {
  const A = new Set(tokens(a).map(stem));
  const B = new Set(tokens(b).map(stem));
  const [small, large] = A.size <= B.size ? [A, B] : [B, A];
  if (small.size < 2 || ![...small].every((w) => large.has(w))) return 0;
  const extra = large.size - small.size;
  return extra >= 1 && extra <= MAX_EXTRA_WORDS ? extra : 0;
}
const PRICE_TOLERANCE = 0.3;

type Row = {
  match_id: number;
  offer_id: number;
  offer_title: string;
  offer_brand: string | null;
  offer_gtin: string | null;
  offer_price: number | null;
  product_id: number;
  product_name: string;
  product_brand: string | null;
  product_brand_id: number | null;
  product_gtin: string | null;
  normalized_name: string;
  core_name: string;
  size_value: number | null;
  size_unit: string | null;
  unit_count: number | null;
  pack_multiplier: number;
  is_bundle: boolean;
  spf: string | null;
  shade: string | null;
  listing_titles: string[] | null;
  median_price: number | null;
  same_store: boolean;
};

/** Pending proposals shown in the review queue (all of them, or the given ids). */
function loadPending(db: Database, ids?: number[], veraOnly = false) {
  return db.execute<Row>(sql`
    select pm.id::int as match_id, o.id as offer_id, o.title as offer_title, o.brand_raw as offer_brand, o.gtin as offer_gtin,
      o.price_millimes as offer_price,
      p.id as product_id, p.name as product_name, b.name as product_brand, p.brand_id as product_brand_id, p.gtin as product_gtin,
      p.normalized_name, p.core_name, p.size_value, p.size_unit, p.unit_count, p.pack_multiplier, p.is_bundle, p.spf, p.shade,
      (select array_agg(distinct c.title) from merchant_offers c
        where c.product_id = p.id and c.id <> o.id and c.status = 'active') as listing_titles,
      (select percentile_cont(0.5) within group (order by c.price_millimes) from merchant_offers c
        where c.product_id = p.id and c.id <> o.id and c.status = 'active' and c.price_millimes is not null)::int as median_price,
      exists (select 1 from merchant_offers c
        where c.product_id = p.id and c.id <> o.id and c.merchant_id = o.merchant_id and c.status = 'active') as same_store
    from product_matches pm
    join merchant_offers o on o.id = pm.offer_id
    join products p on p.id = pm.product_id and p.merged_into_id is null
    left join brands b on b.id = p.brand_id
    where pm.status = 'pending' and o.match_status <> 'manual' and o.product_id is distinct from pm.product_id
      and exists (select 1 from merchant_offers c where c.product_id = pm.product_id and c.id <> o.id and c.status in ('active', 'missing'))
      ${veraOnly ? VERA_SCOPE : sql``}
      ${ids ? sql`and pm.id in (${sql.join(ids.map((i) => sql`${i}`), sql`, `)})` : sql``}`);
}

/** For the review page: why each proposal still needs a human, and the price of the proposed product. */
export async function explainMatches(db: Database, ids: number[]): Promise<Map<number, { why: string; medianPrice: number | null }>> {
  const out = new Map<number, { why: string; medianPrice: number | null }>();
  if (!ids.length) return out;
  const res = await loadPending(db, ids);
  for (const r of res.rows) out.set(r.match_id, { why: decide(r).why, medianPrice: r.median_price });
  return out;
}

/** Proposals that concern a product sold by VeraPara (the proposed product or the offer's current one). */
export const VERA_SCOPE = sql`and (pm.product_id in (select vo.product_id from merchant_offers vo join merchants vm on vm.id = vo.merchant_id
    where vm.is_own_store and vo.status = 'active' and vo.product_id is not null)
  or o.product_id in (select vo.product_id from merchant_offers vo join merchants vm on vm.id = vo.merchant_id
    where vm.is_own_store and vo.status = 'active' and vo.product_id is not null))`;

export type AutoReviewDecision = { matchId: number; offer: string; product: string; why: string };

export async function autoResolveMatches(
  db: Database,
  opts: { dryRun?: boolean; log?: (m: string) => void; stats?: Map<string, number>; samples?: string[] } = {},
): Promise<{ pending: number; approved: AutoReviewDecision[]; rejected: AutoReviewDecision[] }> {
  const log = opts.log ?? (() => {});
  const res = await loadPending(db);

  const qualifying = new Map<number, { r: Row; why: string }[]>();
  const offersSeen = new Set<number>();
  for (const r of res.rows) {
    offersSeen.add(r.offer_id);
    const d = decide(r);
    if (opts.samples && !d.ok) opts.samples.push(`${d.why} | ${r.offer_title} | ${r.product_name}`);
    if (opts.stats) opts.stats.set(d.ok ? "ok" : d.why.replace(/[\d.,]+/g, "N").replace(/\(.*$/, "").trim(), (opts.stats.get(d.ok ? "ok" : d.why.replace(/[\d.,]+/g, "N").replace(/\(.*$/, "").trim()) ?? 0) + 1);
    if (d.ok) qualifying.set(r.offer_id, [...(qualifying.get(r.offer_id) ?? []), { r, why: d.why }]);
  }

  const approved: AutoReviewDecision[] = [];
  const rejected: AutoReviewDecision[] = [];
  for (const r of res.rows) {
    const d = decide(r);
    if (!d.reject) continue;
    rejected.push({ matchId: r.match_id, offer: r.offer_title, product: r.product_name, why: d.why });
    if (!opts.dryRun) await rejectCandidate(db, r.match_id, null);
  }
  for (const list of qualifying.values()) {
    if (list.length !== 1) continue; // two plausible products: a human decides
    const { r, why } = list[0];
    approved.push({ matchId: r.match_id, offer: r.offer_title, product: r.product_name, why });
    log(`${r.offer_title}  →  ${r.product_name}  (${why})`);
    if (!opts.dryRun) await approveCandidate(db, r.match_id, null);
  }
  return { pending: res.rows.length, approved, rejected };
}

/** Why a proposal is (ok) or is not validated automatically. */
export function decide(r: Row): { ok: boolean; why: string; reject?: boolean } {
  if (r.same_store) return no("le site vend déjà ce produit sous une autre fiche");
  if (r.offer_price === null) return no("prix inconnu");
  const price = r.median_price;
  const priceOk = price === null || Math.abs(r.offer_price - price) / price <= PRICE_TOLERANCE;
  if (!priceOk) return no(`écart de prix ${Math.round(((r.offer_price - price!) / price!) * 100)} %`);

  const brand = brandRelation(r.offer_brand, r.offer_title, r.product_brand, r.product_name);
  if (brand === "different") return no("marques différentes");
  // Brands already checked as compatible: give both sides the same id so the score counts it.
  const offer: Comparable = { ...deriveAttributes(r.offer_title, r.offer_brand), brandId: 1, gtin: r.offer_gtin };
  const product: Comparable = {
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
    gtin: r.product_gtin,
  };
  if ((offer.sizeValue === null) !== (product.sizeValue === null)) return no("contenance absente d'un côté");
  const m = scoreMatch(offer, product);
  if (m.conflicts.length) {
    const hard = provenDifferent(offer, product, [r.offer_title, r.product_name]);
    return hard ? { ok: false, why: hard, reject: true } : no(m.conflicts[0]);
  }
  if (m.reasons.includes("teinte précisée d'un seul côté")) return no("teinte précisée d'un seul côté");
  const v0 = variantDifference(offer.coreName, product.coreName);
  if (v0.length) return no(`variante : ${v0.join(", ")}`);

  let best = m.score;
  let sameListing = sameWords(offer.coreName, product.coreName);
  let contained = containedWords(offer.coreName, product.coreName);
  for (const t of r.listing_titles ?? []) {
    const a = deriveAttributes(t, r.product_brand);
    const lm = scoreMatch(offer, { ...a, brandId: 1, gtin: null });
    // Every listing already in the product must fit: a mixed product is not a safe target.
    if (lm.conflicts.length) return no(`fiche existante : ${lm.conflicts[0]}`);
    if (lm.score < HOMOGENEOUS_SCORE) return no("fiche existante très différente");
    const v = variantDifference(offer.coreName, a.coreName);
    if (v.length) return no(`variante : ${v.join(", ")}`);
    best = Math.max(best, lm.score);
    if (sameWords(offer.coreName, a.coreName)) sameListing = true;
    contained = Math.max(contained, containedWords(offer.coreName, a.coreName));
  }
  if (sameListing) return { ok: true, why: "mêmes mots" };
  if (best >= AUTO_SCORE) return { ok: true, why: `similarité ${Math.round(best * 100)} %` };
  if (contained && best >= CONTAINED_SCORE && Math.abs(r.offer_price - (price ?? r.offer_price)) / (price ?? r.offer_price) <= CONTAINED_PRICE_TOLERANCE)
    return { ok: true, why: `même nom avec ${contained} mot(s) en plus, similarité ${Math.round(best * 100)} %` };
  // Stores sometimes reuse a wrong barcode, so it never replaces the checks above: it only lowers the score needed.
  const sameGtin = Boolean(r.offer_gtin && r.product_gtin && r.offer_gtin === r.product_gtin);
  if (sameGtin && best >= GTIN_SCORE) return { ok: true, why: `même code-barres, similarité ${Math.round(best * 100)} %` };
  return no(`noms trop différents (${Math.round(best * 100)} %)`);
}

const no = (why: string) => ({ ok: false, why });

/**
 * Close-out decision for the proposals that concern VeraPara products: each one
 * is either validated or refused, so the list is empty and pricing can start.
 * Validated only with real evidence (same barcode, same words, the same name
 * plus one or two words, or a similarity >= 80 %), prices within 40 %, and
 * never against a difference: size in the same unit, written SPF, pack,
 * quantity, gift set, shade, numbers written on both sides, variant word.
 * Everything else is refused: the offer stays a separate product (as today),
 * it is never attached to the wrong one.
 */
export function closeOutDecision(r: Row): { approve: boolean; why: string } {
  const refuse = (why: string) => ({ approve: false, why });
  if (r.same_store) return refuse("le site vend déjà ce produit sous une autre fiche");
  if (r.offer_price === null) return refuse("prix inconnu");
  if (brandRelation(r.offer_brand, r.offer_title, r.product_brand, r.product_name) === "different") return refuse("marques différentes");
  const offer: Comparable = { ...deriveAttributes(r.offer_title, r.offer_brand), brandId: 1, gtin: r.offer_gtin };
  const product: Comparable = {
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
    gtin: r.product_gtin,
  };
  const sameGtin = Boolean(r.offer_gtin && r.product_gtin && r.offer_gtin === r.product_gtin);
  const price = r.median_price;
  const gap = price ? Math.abs(r.offer_price - price) / price : 0;
  if (gap > (sameGtin ? 0.6 : 0.4)) return refuse(`écart de prix ${Math.round(gap * 100)} %`);

  const targets = [{ c: product, title: r.normalized_name }, ...(r.listing_titles ?? []).map((t) => ({ c: { ...deriveAttributes(t, r.product_brand), brandId: 1, gtin: null } as Comparable, title: t }))];
  const offerNumbers = titleNumbers(r.offer_title);
  let best = 0;
  let words = false;
  let contained = false;
  for (const t of targets) {
    const m = scoreMatch(offer, t.c);
    const conflicts = m.conflicts.filter((c) => !c.startsWith("références numériques"));
    if (conflicts.length) return refuse(conflicts[0]);
    const n = titleNumbers(t.title);
    if (offerNumbers.size && n.size && ![...offerNumbers].every((x) => n.has(x)) && ![...n].every((x) => offerNumbers.has(x)))
      return refuse(`chiffres différents (${[...offerNumbers].join(",")} / ${[...n].join(",")})`);
    const v = variantConflict(offer.coreName, t.c.coreName);
    if (v.length) return refuse(`variante : ${v.join(", ")}`);
    if (m.reasons.includes("teinte précisée d'un seul côté")) return refuse("teinte précisée d'un seul côté");
    best = Math.max(best, m.score);
    if (sameWords(offer.coreName, t.c.coreName)) words = true;
    if (containedWords(offer.coreName, t.c.coreName)) contained = true;
  }
  if (sameGtin && best >= 0.5) return { approve: true, why: `même code-barres (${Math.round(best * 100)} %)` };
  if (words) return { approve: true, why: "mêmes mots" };
  if (contained) return { approve: true, why: `même nom + 1 ou 2 mots (${Math.round(best * 100)} %)` };
  if (best >= 0.8) return { approve: true, why: `noms presque identiques (${Math.round(best * 100)} %)` };
  return refuse(`noms différents (${Math.round(best * 100)} %)`);
}

/** Validate or refuse every pending proposal that concerns a VeraPara product. */
export async function closeOutVeraParaMatches(
  db: Database,
  opts: { dryRun?: boolean; log?: (m: string) => void; reviewerId?: number | null } = {},
): Promise<{ examined: number; approved: number; refused: number }> {
  const res = await loadPending(db, undefined, true);
  const byOffer = new Map<number, { r: Row; d: ReturnType<typeof closeOutDecision> }[]>();
  for (const r of res.rows) byOffer.set(r.offer_id, [...(byOffer.get(r.offer_id) ?? []), { r, d: closeOutDecision(r) }]);
  let approved = 0;
  let refused = 0;
  for (const list of byOffer.values()) {
    const ok = list.filter((x) => x.d.approve);
    // Two products both plausible for one offer: keep the best-scored only if it is the only one with identical words.
    const chosen = ok.length === 1 ? ok[0] : null;
    for (const x of list) {
      const approve = x === chosen;
      opts.log?.(`${approve ? "VALIDÉ " : "REFUSÉ "} ${x.r.offer_title}  →  ${x.r.product_name}  (${approve || !x.d.approve ? x.d.why : "plusieurs produits possibles"})`);
      if (approve) approved++;
      else refused++;
      if (opts.dryRun) continue;
      if (approve) await approveCandidate(db, x.r.match_id, opts.reviewerId ?? null);
      else await rejectCandidate(db, x.r.match_id, opts.reviewerId ?? null);
    }
  }
  return { examined: res.rows.length, approved, refused };
}
