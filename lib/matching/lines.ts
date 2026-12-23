import { normalizeText } from "../text/normalize";

/**
 * Product ranges ("gammes") inside a brand, read from product titles:
 * "SVR TOPIALYSE GEL LAVANT 200ML" → range "Topialyse", "SVR SUN SECURE BLUR" →
 * "Sun Secure". Pure helpers; the database side is in lib/matching/line-store.ts.
 */

/** Words that name a kind of product, not a range: a title starting with one has no detectable range. */
const GENERIC = new Set(
  (
    "creme crem gel eau lait huile baume spray brume serum stick ampoule masque shampooing shampoing apres savon pain lotion fluide mousse " +
    "gelee deo deodorant roll on soin soins coffret trousse pack lot kit duo trio offre mini travel bebe bb cc dd la le les l d de du des et " +
    "a au aux en pour avec sans nouveau new contour creme stylo patch patchs complement gelules comprimes capsules sirop solution poudre " +
    "dentifrice brosse bain douche nettoyant demaquillant tonique exfoliant gommage vernis rouge mascara crayon fond teint"
  ).split(" "),
);

const words = (s: string) =>
  normalizeText(s)
    .split(" ")
    .map((w) => w.replace(/\+$/, ""))
    .filter(Boolean);

/** The title's words after the brand name (when the title starts with it). */
export function titleAfterBrand(title: string, brandNames: string[]): string[] {
  const t = words(title);
  let best = 0;
  for (const b of brandNames) {
    const bw = words(b);
    let i = 0;
    while (i < bw.length && t[i] === bw[i]) i++;
    if (i === bw.length && i > best) best = i;
  }
  return t.slice(best);
}

/**
 * Proposed range for a title: its first distinctive word after the brand
 * ("topialyse"), two words when the first is short ("sun secure", "ak secure").
 * Null when the title starts with a generic word ("creme", "eau", …).
 */
export function lineKey(title: string, brandNames: string[]): string | null {
  const rest = titleAfterBrand(title, brandNames);
  const first = rest[0];
  if (!first || GENERIC.has(first) || /^\d/.test(first)) return null;
  if (first.length <= 3) {
    const second = rest[1];
    if (!second || GENERIC.has(second) || /^\d/.test(second)) return null;
    return `${first} ${second}`;
  }
  return first;
}

/** Display name for a key: "sun secure" → "Sun Secure". */
export function lineName(key: string): string {
  return key
    .split(" ")
    .map((w) => (w.length <= 2 ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1)))
    .join(" ");
}

/** Normalize a keyword typed by an admin ("Sun-Secure" → "sun secure"). */
export function normalizeKeyword(k: string): string {
  return words(k).join(" ");
}

/**
 * The range whose keyword appears in the title as whole words. A keyword right
 * after the brand ("SVR TOPIALYSE …") wins over one found later in the title;
 * then the longest keyword wins ("sun secure blur" over "sun secure").
 */
export function matchLine<T extends { id: number; keywords: string[] }>(titles: string[], lines: T[], brandNames: string[] = []): T | null {
  const hay = titles.map((t) => ` ${words(t).join(" ")} `);
  const heads = titles.map((t) => ` ${titleAfterBrand(t, brandNames).join(" ")} `);
  let best: T | null = null;
  let bestScore = 0;
  for (const l of lines) {
    for (const k of l.keywords) {
      const kw = normalizeKeyword(k);
      if (!kw) continue;
      const score = heads.some((h) => h.startsWith(` ${kw} `)) ? 1000 + kw.length : hay.some((h) => h.includes(` ${kw} `)) ? kw.length : 0;
      if (score > bestScore) {
        best = l;
        bestScore = score;
      }
    }
  }
  return best;
}
