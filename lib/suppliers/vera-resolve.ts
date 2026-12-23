import { sql } from "drizzle-orm";
import type { Database } from "../db/client";
import { deriveAttributes } from "../matching/attributes";
import { variantConflict } from "../matching/own-duplicates";
import { titleNumbers } from "../matching/product-merge";
import { extractShade, normalizeText, tokens } from "../text/normalize";
import { getFingerprints, photoDistance, SAME_PHOTO_MAX_DISTANCE } from "./image-fingerprint";
import { expandAbbreviations } from "./parse";

/**
 * Find the Santé Access article of every VeraPara product that has no purchase
 * price yet, starting from the product (the catalogue-wide matcher in match.ts
 * starts from the article). Wholesale designations are short and abbreviated
 * ("CLARENIA DEO ANTI-TRANSPIRANT ECLAIR 50ML"), so words are compared by prefix
 * and the article's words weigh more than the retail title's.
 *
 * Never linked: another size or quantity, another SPF, other numbers (shade
 * 9.8 / 9.3, Xerial 10 / 30), another variant (teintée, nuit, gel / crème…),
 * another brand, a set on one side only. A link is automatic only when the
 * evidence is strong and unambiguous; otherwise the article is proposed on
 * /admin/tarifs ("Article à lier") for one click.
 */

export type ResolveDecision = "auto" | "propose" | "none";

export type SideText = { title: string; brand: string | null };

export type PairScore = {
  score: number;
  /** Hard reasons the two are different products (empty when compatible). */
  conflicts: string[];
  /** Weaker doubts: the pair may only be proposed, never linked automatically. */
  doubts: string[];
  reasons: string[];
};

/** Abbreviations seen in Santé Access designations that a prefix does not cover. */
const EXTRA: [RegExp, string][] = [
  [/\bSH\b/g, "SHAMPOOING"],
  [/\bCH\b/g, "CHEVEUX"],
  [/\bBAD\b/g, "BROSSE A DENTS"],
  [/\bANTI[- ]?PELL\b/g, "ANTIPELLICULAIRE"],
  [/\bB\s?\/\s?(\d+)\b/g, "$1 UNITES"],
  [/\bBTE\s?(\d+)\b/g, "$1 UNITES"],
  [/\bSACH\b/g, "SACHETS"],
  [/\bAD\b/g, "ADULTE"],
  [/\bTTE\b/g, "TEINTE"],
  [/\bBB\b/g, "BEBE"],
  [/\bGROSS\b/g, "GROSSESSE"],
  [/\bAP[- ]?SHAMP(OOING)?\b/g, "APRES SHAMPOOING"],
];

/** Same thing written two ways, on both sides. */
const BOTH: [RegExp, string][] = [
  [/\bSTICKS\b/g, "SACHETS"],
  [/\bGUMMIES\b/g, "GUMMIES"],
];

/** Results per text, computed once: the same designations are compared thousands of times. */
function memo<A extends unknown[], R>(fn: (...a: A) => R): (...a: A) => R {
  const cache = new Map<string, R>();
  return (...a: A) => {
    const k = JSON.stringify(a);
    let v = cache.get(k);
    if (v === undefined && !cache.has(k)) {
      if (cache.size > 200_000) cache.clear();
      v = fn(...a);
      cache.set(k, v);
    }
    return v as R;
  };
}

const bothRaw = (s: string) => {
  let t = ` ${s.toUpperCase()} `;
  for (const [re, r] of BOTH) t = t.replace(re, r);
  return t.replace(/\s+/g, " ").trim();
};
const both = memo(bothRaw);

export const supplierText = memo((title: string): string => {
  let s = ` ${expandAbbreviations(title)} `;
  for (const [re, rep] of EXTRA) s = s.replace(re, rep);
  return both(s);
});

const SIZE_TOKEN = /^\d+(?:\.\d+)?(?:ml|g|gr|grs|mg|l|cl|kg|unites?)?$/;
const stem = (t: string) => t.replace(/[sx]$/, "").replace(/e{1,2}$/, "");

/** Content words: no brand words, sizes, pure numbers or one-letter words. */
const contentWords = memo(contentWordsRaw);
function contentWordsRaw(s: string, brand: string | null): string[] {
  const brandWords = new Set(brand ? tokens(brand) : []);
  return [...new Set(tokens(s).map((t) => t.replace(/\+$/, "")))].filter((t) => t.length > 1 && !brandWords.has(t) && !SIZE_TOKEN.test(t) && t !== "unites");
}

/** Same word, same stem, or one is the start of the other (4 letters at least: "eclair" / "eclaircissant"). */
export function wordsMatch(a: string, b: string): boolean {
  if (a === b || stem(a) === stem(b)) return true;
  const [s, l] = a.length <= b.length ? [a, b] : [b, a];
  return s.length >= 4 && l.startsWith(s);
}

const attributes = memo((text: string, brand: string | null) => deriveAttributes(text, brand));
const tokensOf = memo((s: string) => tokens(s));

const coverage = (from: string[], into: string[]) => (from.length ? from.filter((w) => into.some((x) => wordsMatch(w, x))).length / from.length : 0);

/** Numbers as written, without dots ("6006.11" = "600611"); durations ("48H") do not name a product. */
const numbersOf = memo((s: string) => new Set([...titleNumbers(s.replace(/\b\d+\s?H\b/gi, " "))].map((n) => n.replace(/\./g, ""))));

function sameSize(a: ReturnType<typeof deriveAttributes>, b: ReturnType<typeof deriveAttributes>): boolean | null {
  if (a.sizeValue === null || b.sizeValue === null) return null;
  // ml and g are written interchangeably for creams.
  const unit = (u: string | null) => (u === "g" ? "ml" : u);
  return unit(a.sizeUnit) === unit(b.sizeUnit) && Math.abs(a.sizeValue - b.sizeValue) < 0.01 * Math.max(a.sizeValue, b.sizeValue) + 1e-9;
}

/**
 * One-letter identities that tokens() drops: vitamins ("vitamine B" / "vitamine C",
 * "C+E"), letters in a range name ("Acniben 1" is numbers, "Mare B" is a letter).
 */
export const identityLetters = memo(identityLettersRaw);
function identityLettersRaw(s: string): Set<string> {
  const t = ` ${normalizeText(s).replace(/\+/g, " + ")} `;
  const out = new Set<string>();
  for (const m of t.matchAll(/\bvit(?:amine|amines|amin)?s?((?:\s+\+?\s*[a-z]\d{0,2}\b)+)/g)) {
    for (const l of m[1].match(/[a-z]\d{0,2}/g) ?? []) out.add(l);
  }
  // Isolated capital letters elsewhere ("MARE B", "PEPTIDE K"), except French one-letter words.
  for (const m of t.matchAll(/\s([b-ce-km-rt-z])(?=\s)/g)) out.add(m[1]);
  return out;
}

/** Words that name another version when present on one side only: never linked without a look. */
/** Shade with gender endings removed ("claire" = "clair", "doree" = "dore"). */
const shadeOf = memo((t: string) => {
  const x = extractShade(t);
  return x ? x.replace(/\b(clair|fonce|dore|naturel|universel)(l?e)\b/g, "$1").replace(/\s+/g, " ").trim() : null;
});
const SIGNIFICANT = ["travel", "voyage", "mini", "junior", "kids", "enfant", "bebe", "baby", "homme", "men", "femme", "women", "intense", "forte", "fort", "extra", "eclair", "teint", "recharge", "silver", "senior", "max", "ultra", "nuit", "night", "jour", "plus", "duo", "trio", "offert", "gratuit", "glow"];
const significant = (w: string) => SIGNIFICANT.some((x) => w === x || (x.length >= 5 && w.startsWith(x)));

/** Compare a Santé Access designation with a VeraPara title. */
export function scoreSupplierPair(supplier: SideText, ownSide: SideText): PairScore {
  const sText = supplierText(supplier.title);
  const own = { ...ownSide, title: both(ownSide.title) };
  const conflicts: string[] = [];
  const doubts: string[] = [];
  const reasons: string[] = [];

  // Brand: the article must name the product's brand (or be of the same detected brand).
  const brandWords = own.brand ? tokensOf(own.brand) : [];
  const sTokens = tokensOf(sText);
  const compact = (x: string) => normalizeText(x).replace(/[^a-z0-9]/g, "");
  // "A-Derma" is written "ADERMA", "Esth'Elle" "ESTH'ELLE": compare without spaces and signs too.
  const brandNamed =
    (brandWords.length > 0 && brandWords.some((w) => w.length >= 3 && sTokens.some((t) => wordsMatch(w, t)))) ||
    (!!own.brand && compact(own.brand).length >= 4 && compact(sText).startsWith(compact(own.brand)));
  // The supplier may file a range as its own brand (Vichy "Dercos", Esthelle "Calino"): fine when the product's title names it.
  const supplierBrandInTitle = !!supplier.brand && compact(supplier.brand).length >= 4 && compact(own.title).includes(compact(supplier.brand));
  const sameBrandRecord = !!own.brand && !!supplier.brand && normalizeText(own.brand) === normalizeText(supplier.brand);
  if (own.brand && supplier.brand && !sameBrandRecord && !brandNamed && !supplierBrandInTitle) conflicts.push("marques différentes");
  else if (own.brand && !brandNamed && !sameBrandRecord) doubts.push("marque absente de la désignation");
  // No brand on the product: the article's brand ("ADOLOR …") must be written in its title.
  else if (!own.brand && supplier.brand && !supplierBrandInTitle) doubts.push("marque de l’article absente du titre");
  else if (own.brand || supplier.brand) reasons.push("même marque");
  // Brand words are left out of the comparison only where they are known to be the same brand.
  const brand = own.brand ?? (supplierBrandInTitle ? supplier.brand : null);

  const sa = attributes(sText, brand);
  const ow = attributes(own.title, brand);
  const size = sameSize(sa, ow);
  if (size === false) conflicts.push("contenances différentes");
  else if (size === null) {
    if (sa.sizeValue !== null || ow.sizeValue !== null) doubts.push("contenance d’un seul côté");
  } else reasons.push("même contenance");
  if (sa.spf && ow.spf && sa.spf !== ow.spf) conflicts.push("SPF différents");
  if (sa.isBundle !== ow.isBundle) conflicts.push("coffret ou lot d’un seul côté");
  // Shades: "TRES CLAIR" and "TEINTE CLAIRE" are two articles, even with the same photo.
  const shadeS = shadeOf(sText);
  const shadeO = shadeOf(own.title);
  if (shadeS && shadeO && shadeS !== shadeO) conflicts.push(`teintes différentes (${shadeS} / ${shadeO})`);
  else if (!shadeS !== !shadeO) doubts.push(`teinte d’un seul côté (${shadeS ?? shadeO})`);

  const nS = numbersOf(sText);
  const nO = numbersOf(own.title);
  const onlyS = [...nS].filter((n) => !nO.has(n));
  const onlyO = [...nO].filter((n) => !nS.has(n));
  if (onlyS.length && onlyO.length) conflicts.push(`chiffres différents (${onlyS.join(", ")} / ${onlyO.join(", ")})`);
  else if (onlyS.length || onlyO.length) doubts.push(`chiffre d’un seul côté (${[...onlyS, ...onlyO].join(", ")})`);

  // Same shade on both sides: the word "teinte" written on one side only is not another version.
  const noTint = (t: string) => (shadeS && shadeS === shadeO ? t.replace(/\bteintee?\b/gi, " ") : t);
  const variants = variantConflict(noTint(sText), noTint(own.title));
  if (variants.length) conflicts.push(`variante : ${variants.join(", ")}`);

  const lS = identityLetters(sText);
  const lO = identityLetters(own.title);
  const lOnlyS = [...lS].filter((l) => !lO.has(l));
  const lOnlyO = [...lO].filter((l) => !lS.has(l));
  if (lOnlyS.length && lOnlyO.length) conflicts.push(`lettres différentes (${lOnlyS.join(", ")} / ${lOnlyO.join(", ")})`);
  else if (lOnlyS.length || lOnlyO.length) doubts.push(`lettre d’un seul côté (${[...lOnlyS, ...lOnlyO].join(", ")})`);

  const wS = contentWords(sText, brand);
  const wO = contentWords(own.title, brand);
  const missing = [...wS.filter((w) => !wO.some((x) => wordsMatch(w, x))), ...wO.filter((w) => !wS.some((x) => wordsMatch(w, x)))].filter(significant);
  if (missing.length) doubts.push(`mot d’un seul côté : ${[...new Set(missing)].join(", ")}`);
  const covS = coverage(wS, wO);
  const covO = coverage(wO, wS);
  const score = Math.round((0.65 * covS + 0.35 * covO) * 1000) / 1000;
  if (wS.length < 1) doubts.push("désignation trop courte");
  reasons.push(`mots de l’article retrouvés : ${Math.round(covS * 100)} %`);
  return { score, conflicts, doubts, reasons };
}

/* ------------------------------------------------------------------ */
/* Database pass                                                       */
/* ------------------------------------------------------------------ */

type OwnRow = { product_id: number; brand_id: number | null; brand: string | null; shop_titles: string[]; titles: string[]; own_price: number | null };
type ItemRow = {
  id: number;
  code: string | null;
  title: string;
  brand_id: number | null;
  brand: string | null;
  price_ttc: number | null;
  product_id: number | null;
  match_status: string;
  linked_to_own: boolean;
  in_stock: boolean;
};

export type ResolveReport = {
  scanned: number;
  /** Old proposals withdrawn because the strict rules see two different products. */
  withdrawn: number;
  linked: { product: string; item: string; score: number; how: string }[];
  proposed: { product: string; item: string; score: number; how: string }[];
  none: number;
};

const AUTO_SCORE = 0.85;
/** Every word of the article found, only the brand left unwritten ("TABASTOP GELULES B/30"). */
const AUTO_SCORE_NO_BRAND = 0.95;
/** With the same photo, a name this close is enough. */
const AUTO_SCORE_PHOTO = 0.6;
const PROPOSE_SCORE = 0.65;
/** Higher bar when the article does not name the brand (could be another brand's product). */
const PROPOSE_SCORE_NO_BRAND = 0.75;
/** Lowest score against VeraPara's own titles for an automatic link found through a competitor's title. */
const OWN_TITLE_MIN = 0.5;
/** Kept as candidates so that a matching photo can still confirm them. */
const CANDIDATE_SCORE = 0.5;
/** The best article must beat the next one by this much to be linked without a look. */
const AUTO_LEAD = 0.1;

/** Index key of a word: its first 4 letters, so abbreviations meet the full word. */
const keyOf = (w: string) => w.slice(0, 4);

/** Doubts a matching photo may lift: the brand left out, or a descriptive word missing ("apaisante"). */
const PHOTO_LIFTS = (d: string) =>
  d.startsWith("marque absente") || (d.startsWith("mot d’un seul côté") && !/travel|voyage|mini|duo|trio|offert|gratuit|recharge|kids|junior|enfant|bebe|baby|teint/.test(d));

type OwnFull = OwnRow & { comp_titles: string[]; image_url: string | null };
type ItemFull = ItemRow & { image_url: string | null };

export async function resolveVeraParaSupplierItems(
  db: Database,
  opts: { dryRun?: boolean; photos?: boolean; log?: (m: string) => void } = {},
): Promise<ResolveReport> {
  const log = opts.log ?? (() => {});
  const ownRes = await db.execute<OwnFull>(sql`
    select p.id as product_id, p.brand_id, b.name as brand,
      array_remove(array_agg(distinct o.title), null) as shop_titles,
      array_remove(array_agg(distinct o.title) || array[p.name], null) as titles,
      min(o.price_millimes)::int as own_price,
      (array_remove(array_agg(o.image_url), null))[1] as image_url,
      -- Other stores' titles: some copy the distributor's designation word for word.
      coalesce((select array_agg(distinct c.title) from merchant_offers c join merchants cm on cm.id = c.merchant_id and not cm.is_own_store
        where c.product_id = p.id and c.status = 'active'), '{}') as comp_titles
    from merchant_offers o
    join merchants m on m.id = o.merchant_id and m.is_own_store
    join products p on p.id = o.product_id and p.merged_into_id is null
    left join brands b on b.id = p.brand_id
    where o.status = 'active'
      and not exists (select 1 from supplier_items si where si.product_id = p.id and si.status = 'active')
    group by p.id, b.name`);
  // Free articles, proposals, and articles attached to a product VeraPara does not sell.
  const itemRes = await db.execute<ItemFull>(sql`
    select si.id, si.code, si.title, si.brand_id, b.name as brand, si.price_ttc_millimes as price_ttc, si.product_id, si.match_status,
      si.image_url, (si.availability = 'in_stock') as in_stock,
      exists (select 1 from merchant_offers o join merchants m on m.id = o.merchant_id and m.is_own_store
        where o.product_id = si.product_id and o.status = 'active') as linked_to_own
    from supplier_items si left join brands b on b.id = si.brand_id
    where si.status = 'active' and si.match_status not in ('rejected', 'manual') and si.price_ttc_millimes is not null`);
  const items = itemRes.rows.filter((i) => !i.linked_to_own);
  log(`${ownRes.rows.length} produit(s) VeraPara sans article Santé Access · ${items.length} article(s) disponibles`);

  // Inverted index on 4-letter word keys.
  const index = new Map<string, number[]>();
  items.forEach((it, i) => {
    for (const k of new Set(contentWords(supplierText(it.title), it.brand).filter((w) => w.length >= 3).map(keyOf))) index.set(k, [...(index.get(k) ?? []), i]);
  });

  /** `own`: best score against VeraPara's own titles (shop title, product name), without the competitors'. */
  type Cand = { item: ItemFull; s: PairScore; own: number; photo?: number };
  const perProduct = new Map<number, Cand[]>();
  for (const p of ownRes.rows) {
    const all = [...p.titles, ...p.comp_titles.slice(0, 8)];
    const hits = new Map<number, number>();
    for (const t of all) {
      for (const k of new Set(contentWords(t, p.brand).filter((w) => w.length >= 3).map(keyOf))) {
        for (const i of index.get(k) ?? []) hits.set(i, (hits.get(i) ?? 0) + 1);
      }
    }
    const cands: Cand[] = [];
    for (const [i, n] of hits) {
      const item = items[i];
      const sameBrand = p.brand_id !== null && item.brand_id === p.brand_id;
      if (n < (sameBrand ? 1 : 2)) continue;
      // Quick check before the full comparison: most of the article's words must appear in one of the titles.
      const itemW = contentWords(supplierText(item.title), item.brand);
      if (!all.some((t) => coverage(itemW, contentWords(both(t), p.brand)) >= 0.4)) continue;
      // The shop's own title decides conflicts; the score is the best of every title of the product.
      const scores = all.map((t) => ({ t, s: scoreSupplierPair({ title: item.title, brand: item.brand }, { title: t, brand: p.brand }) }));
      const binding = p.shop_titles.length ? scores.filter((x) => p.shop_titles.includes(x.t)) : scores.filter((x) => p.titles.includes(x.t));
      if (binding.some((x) => x.s.conflicts.length)) continue;
      const best = scores.filter((x) => !x.s.conflicts.length).sort((a, b) => b.s.score - a.s.score)[0]?.s;
      if (!best || best.score < CANDIDATE_SCORE) continue;
      // Doubts found on the shop title count too.
      const doubts = [...new Set([...best.doubts, ...binding.flatMap((x) => x.s.doubts)])];
      const own = Math.max(0, ...scores.filter((x) => p.titles.includes(x.t) && !x.s.conflicts.length).map((x) => x.s.score));
      cands.push({ item, s: { ...best, doubts }, own });
    }
    cands.sort((a, b) => b.s.score - a.s.score || Number(b.item.in_stock) - Number(a.item.in_stock));
    perProduct.set(p.product_id, cands.slice(0, 6));
  }

  // An article goes to one product only: the one it fits best.
  const bestFor = new Map<number, { productId: number; score: number }>();
  for (const [pid, cands] of perProduct) {
    for (const c of cands) {
      const cur = bestFor.get(c.item.id);
      if (!cur || c.s.score > cur.score) bestFor.set(c.item.id, { productId: pid, score: c.s.score });
    }
  }

  const byId = new Map(ownRes.rows.map((p) => [p.product_id, p]));
  const priceOkFor = (pid: number, c: Cand) => {
    const own = byId.get(pid)?.own_price ?? null;
    const ratio = own && c.item.price_ttc ? c.item.price_ttc / own : null;
    return { ok: ratio !== null && ratio >= 0.3 && ratio <= 1.3, ratio };
  };
  const freeOf = (pid: number) => (perProduct.get(pid) ?? []).filter((c) => bestFor.get(c.item.id)?.productId === pid);
  // A competitor's title may find the article, but VeraPara's own title must resemble it too (their listings can be wrong).
  const textAuto = (pid: number, top: Cand, second: Cand | undefined) =>
    top.own >= OWN_TITLE_MIN &&
    priceOkFor(pid, top).ok &&
    (!second || top.s.score - second.s.score >= AUTO_LEAD) &&
    (top.item.product_id === null || top.s.score >= 0.9) &&
    ((top.s.score >= AUTO_SCORE && !top.s.doubts.length) ||
      (top.s.score >= AUTO_SCORE_NO_BRAND && top.s.doubts.every((d) => d.startsWith("marque absente"))));
  const distinctSecond = (free: Cand[], top: Cand) => free.find((c) => c !== top && normalizeText(c.item.title) !== normalizeText(top.item.title));

  // Photos: only for products the name alone does not settle.
  if (opts.photos !== false) {
    const urls: string[] = [];
    for (const [pid, cands] of perProduct) {
      const free = freeOf(pid);
      if (!free.length || textAuto(pid, free[0], distinctSecond(free, free[0]))) continue;
      const img = byId.get(pid)?.image_url;
      if (!img) continue;
      urls.push(img);
      for (const c of cands.slice(0, 4)) if (c.item.image_url) urls.push(c.item.image_url);
    }
    const prints = await getFingerprints(db, urls, { log });
    for (const [pid, cands] of perProduct) {
      const own = prints.get(byId.get(pid)?.image_url ?? "");
      if (!own) continue;
      for (const c of cands) {
        const h = c.item.image_url ? prints.get(c.item.image_url) : undefined;
        if (h) c.photo = photoDistance(own, h);
      }
    }
  }

  const report: ResolveReport = { scanned: ownRes.rows.length, withdrawn: 0, linked: [], proposed: [], none: 0 };

  // Proposals made earlier by the catalogue matcher for these products: withdraw those the rules now refuse.
  // The others are re-scored, so the reasons and score shown (and the bulk "propositions sûres") follow the current rules.
  const pending = await db.execute<{ id: number; title: string; brand: string | null; candidate_product_id: number; reasons: unknown }>(sql`
    select si.id, si.title, b.name as brand, si.candidate_product_id, si.match_reasons as reasons from supplier_items si left join brands b on b.id = si.brand_id
    where si.status = 'active' and si.match_status = 'pending_review' and si.candidate_product_id is not null`);
  for (const it of pending.rows) {
    const p = byId.get(it.candidate_product_id);
    if (!p) continue;
    const binding = p.shop_titles.length ? p.shop_titles : p.titles;
    const bad = binding.some((t) => scoreSupplierPair({ title: it.title, brand: it.brand }, { title: t, brand: p.brand }).conflicts.length > 0);
    if (!bad) {
      const best = p.titles
        .map((t) => scoreSupplierPair({ title: it.title, brand: it.brand }, { title: t, brand: p.brand }))
        .filter((x) => !x.conflicts.length)
        .sort((a, b) => b.score - a.score)[0];
      if (best && best.score >= CANDIDATE_SCORE) {
        const hadPhoto = Array.isArray(it.reasons) && it.reasons.includes("même photo");
        const reasons = [...best.reasons, ...(hadPhoto ? ["même photo"] : []), ...best.doubts];
        if (!opts.dryRun) {
          await db.execute(sql`update supplier_items set match_confidence = ${best.score}, match_reasons = ${JSON.stringify(reasons)}::jsonb, match_method = 'fuzzy'
            where id = ${it.id} and match_status = 'pending_review'`);
        }
        continue;
      }
    }
    report.withdrawn++;
    if (!opts.dryRun) {
      await db.execute(sql`update supplier_items set candidate_product_id = null, match_status = 'unmatched', updated_at = now()
        where id = ${it.id} and match_status = 'pending_review'`);
    }
  }

  const samePhoto = (c: Cand) => c.photo !== undefined && c.photo <= SAME_PHOTO_MAX_DISTANCE;
  const taken = new Set<number>();
  for (const [pid] of perProduct) {
    const free = freeOf(pid).filter((c) => !taken.has(c.item.id));
    if (!free.length) {
      report.none++;
      continue;
    }
    let top = free[0];
    let how = "nom";
    let auto = textAuto(pid, top, distinctSecond(free, top));
    if (!auto) {
      // Same photo: the only candidate (by designation) whose photo is the shop's.
      const photoMatches = free.filter(samePhoto);
      const designations = new Set(photoMatches.map((c) => normalizeText(c.item.title)));
      const c = photoMatches[0];
      if (
        c &&
        designations.size === 1 &&
        c.s.score >= AUTO_SCORE_PHOTO &&
        c.own >= AUTO_SCORE_PHOTO - 0.1 &&
        c.s.doubts.every(PHOTO_LIFTS) &&
        priceOkFor(pid, c).ok &&
        (c.item.product_id === null || c.s.score >= 0.85)
      ) {
        top = c;
        auto = true;
        how = "nom + photo";
      } else if (c && c.s.score >= CANDIDATE_SCORE) {
        top = c;
        how = "photo identique";
      }
    }
    const minPropose = top.s.doubts.some((d) => d.startsWith("marque")) ? PROPOSE_SCORE_NO_BRAND : PROPOSE_SCORE;
    if (!auto && !samePhoto(top) && top.s.score < minPropose) {
      report.none++;
      continue;
    }
    taken.add(top.item.id);
    const price = priceOkFor(pid, top);
    const entry = { product: byId.get(pid)?.titles[0] ?? String(pid), item: `${top.item.code} ${top.item.title}`, score: top.s.score, how };
    const reasons = [
      ...top.s.reasons,
      ...(samePhoto(top) ? ["même photo"] : []),
      ...top.s.doubts,
      ...(price.ok ? [] : [`prix d’achat ${price.ratio === null ? "inconnu" : `${Math.round(price.ratio * 100)} % du prix de vente`}`]),
    ];
    if (auto) {
      report.linked.push(entry);
      if (!opts.dryRun) {
        await db.execute(sql`
          update supplier_items set product_id = ${pid}, candidate_product_id = null, match_status = 'auto', match_method = 'fuzzy',
            match_confidence = ${top.s.score}, match_reasons = ${JSON.stringify(reasons)}::jsonb, updated_at = now()
          where id = ${top.item.id} and match_status not in ('rejected', 'manual')`);
      }
    } else if (top.item.product_id === null) {
      // Proposal: shown on the product's row in /admin/tarifs ("Article à lier").
      report.proposed.push(entry);
      if (!opts.dryRun) {
        await db.execute(sql`
          update supplier_items set candidate_product_id = ${pid}, match_status = 'pending_review', match_method = 'fuzzy',
            match_confidence = ${top.s.score}, match_reasons = ${JSON.stringify(reasons)}::jsonb, updated_at = now()
          where id = ${top.item.id} and match_status in ('unmatched', 'pending_review')`);
      }
    } else report.none++;
  }
  return report;
}
