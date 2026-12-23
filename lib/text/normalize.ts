/**
 * Text normalisation shared by the scrapers and the matching engine.
 * Handles French, English and Arabic product titles.
 */

const ARABIC_DIACRITICS = /[\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06ed\u0640]/g;

export function normalizeArabic(s: string): string {
  return s
    .replace(ARABIC_DIACRITICS, "")
    .replace(/[إأآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
}

export function decodeEntities(s: string): string {
  return s
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));
}

/** Lowercase, strip accents/diacritics and punctuation, collapse spaces. */
export function normalizeText(input: string | null | undefined): string {
  if (!input) return "";
  let s = decodeEntities(String(input));
  s = normalizeArabic(s);
  s = s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
  s = s.toLowerCase();
  s = s.replace(/œ/g, "oe").replace(/æ/g, "ae").replace(/ß/g, "ss");
  // Keep decimal separators between digits ("0,5" / "1.5"), "+" (SPF50+)
  s = s.replace(/(\d)[,.](\d)/g, "$1.$2");
  // Multipliers "14*6ml", "2 × 50 ml" -> "14x6ml"
  s = s.replace(/(\d)\s*[*×]\s*(\d)/g, "$1x$2");
  s = s.replace(/[^\p{L}\p{N}.+%/ ]+/gu, " ");
  s = s.replace(/(?<!\d)\.|\.(?!\d)/g, " ");
  s = s.replace(/\s+/g, " ").trim();
  return s;
}

export function slugify(input: string, maxLength = 90): string {
  const s = normalizeText(input)
    .replace(/[+%/.]/g, " ")
    .replace(/[^\p{L}\p{N} ]/gu, "")
    .trim()
    .replace(/\s+/g, "-");
  return s.slice(0, maxLength).replace(/-+$/g, "") || "produit";
}

export type SizeUnit = "ml" | "g" | "mg" | "unit";

export interface Size {
  value: number;
  unit: SizeUnit;
}

const UNIT_MAP: Record<string, { unit: SizeUnit; factor: number }> = {
  ml: { unit: "ml", factor: 1 },
  mls: { unit: "ml", factor: 1 },
  cl: { unit: "ml", factor: 10 },
  dl: { unit: "ml", factor: 100 },
  l: { unit: "ml", factor: 1000 },
  lt: { unit: "ml", factor: 1000 },
  litre: { unit: "ml", factor: 1000 },
  litres: { unit: "ml", factor: 1000 },
  g: { unit: "g", factor: 1 },
  gr: { unit: "g", factor: 1 },
  grs: { unit: "g", factor: 1 },
  gramme: { unit: "g", factor: 1 },
  grammes: { unit: "g", factor: 1 },
  kg: { unit: "g", factor: 1000 },
  mg: { unit: "mg", factor: 1 },
  "مل": { unit: "ml", factor: 1 },
  "غ": { unit: "g", factor: 1 },
};

const COUNT_WORDS =
  "gelules?|gellules?|capsules?|caps|comprimes?|cps|cp|sachets?|ampoules?|sticks?|unidoses?|doses?|patchs?|lingettes?|pastilles?|gommes?|softgels?|tablettes?|pieces?|pcs|couches?|serviettes?|tampons?|flacons?|tubes?|unites?|pots?";

/**
 * Extract the net content (volume or weight) from a product title.
 * Returns the *last* explicit quantity, which is usually the product size.
 */
export function extractSize(title: string): Size | null {
  const s = normalizeText(title);
  const re = /(?:^|[\s(x*/])(\d+(?:\.\d+)?)\s?(ml|mls|cl|dl|l|lt|litres?|g|gr|grs|grammes?|kg|mg|مل|غ)(?![\p{L}])/gu;
  let match: RegExpExecArray | null;
  let found: Size | null = null;
  while ((match = re.exec(s))) {
    const def = UNIT_MAP[match[2]];
    if (!def) continue;
    const value = Math.round(parseFloat(match[1]) * def.factor * 1000) / 1000;
    if (value <= 0) continue;
    // A milligram dose ("vitamine c 1000mg") is not a net weight unless nothing else exists.
    if (def.unit === "mg" && found) continue;
    found = { value, unit: def.unit };
  }
  return found;
}

/** Number of units in a pack of capsules/sachets/etc. ("B/30", "60 gélules"). */
export function extractUnitCount(title: string): number | null {
  const s = normalizeText(title);
  const box = s.match(/\b(?:b|bt|boite|bte)\s?\/?\s?(\d{1,4})\b/);
  if (box) return Number(box[1]);
  const re = new RegExp(`\\b(\\d{1,4})\\s?(?:${COUNT_WORDS})\\b`);
  const m = s.match(re);
  if (m) return Number(m[1]);
  return null;
}

/** Pack multiplier: "lot de 2", "x2", "2x50ml", "duo", "trio". */
export function extractPackMultiplier(title: string): number {
  const s = normalizeText(title);
  const lot = s.match(/\b(?:lot|pack|set)\s(?:de\s)?(\d{1,2})\b/);
  if (lot) return Number(lot[1]);
  const x = s.match(/(?:^|\s)(?:x\s?(\d{1,2})|(\d{1,2})\s?x)(?=\s|\d|$)/);
  if (x) {
    const n = Number(x[1] ?? x[2]);
    if (n > 1 && n < 50) return n;
  }
  if (/\bduo\b/.test(s)) return 2;
  if (/\btrio\b/.test(s)) return 3;
  return 1;
}

/** Promotional bundle markers that must never be merged with the plain product. */
export function isPromoBundle(title: string): boolean {
  const s = normalizeText(title);
  if (/\b(offert|offerte|offertes|offerts|gratuit|gratuite|coffret|trousse|kit|routine|cadeau|pack|lot|duo|trio|bundle|achete|achetez)\b/.test(s)) return true;
  // "Gel 200ml + Huile 100ml" bundles: a "+" right after a size, or two sizes joined by "+".
  // Formula names such as "Zinc + Vit C" or "SPF50+" are not bundles.
  if (/\d(?:\.\d+)?\s?(?:ml|g|gr|l|cl|mg)\s?\+/.test(s)) return true;
  const sizes = s.match(/\d(?:\.\d+)?\s?(?:ml|g|gr|l|cl)\b/g) ?? [];
  return sizes.length >= 2 && /\s\+\s?|\+\s/.test(s);
}

/** SPF level ("spf50+", "spf 30", "ip50"). */
export function extractSpf(title: string): string | null {
  const s = normalizeText(title);
  const m = s.match(/\b(?:spf|fps|ip)\s?(\d{1,3})(\+)?/);
  if (!m) return null;
  return `${m[1]}${m[2] ?? ""}`;
}

/** Shade / colour / variant numbers ("teinte claire", "n°02", "shade 03"). */
export function extractShade(title: string): string | null {
  const s = normalizeText(title);
  const named = s.match(
    /\b(teinte|teintee|couleur|nuance|shade|ton)\s+([\p{L}\d]+(?:\s(?:clair|claire|fonce|foncee|dore|doree|medium|beige|naturel|naturelle|sable|rose|light|dark))?)/u,
  );
  if (named) return named[2];
  const num = s.match(/\b(?:n|no|num)\s?(\d{1,3}(?:\.\d)?)\b/);
  if (num) return num[1];
  const tone = s.match(/\b(tres clair|tres claire|claire?|foncee?|doree?|medium|beige|naturelle?|sable|ivoire|bronze|transparent|invisible|universel(?:le)?|blond|brun|chatain|noir|rouge|rose|nude|marron)\b/);
  return tone ? tone[1] : null;
}

/** Strip size/promo noise to obtain the core product name used for fuzzy comparison. */
export function coreName(title: string, brand?: string | null): string {
  let s = normalizeText(title);
  if (brand) {
    const b = normalizeText(brand);
    if (b && s.startsWith(b + " ")) s = s.slice(b.length + 1);
    s = s.replace(new RegExp(`\\b${escapeRegExp(b)}\\b`, "g"), " ");
  }
  s = s
    .replace(/\b\d+(?:\.\d+)?\s?(ml|mls|cl|dl|l|lt|litres?|g|gr|grs|grammes?|kg|mg)\b/g, " ")
    .replace(/\b\d{8,14}\b/g, " ") // embedded barcodes
    .replace(/\(?date exp[^)]*\)?/g, " ")
    .replace(/\b(prix|promo|promotion|nouveau|nouvelle|new|offre|special|edition limitee|bf\s?\d{4}|black friday)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return s;
}

function escapeRegExp(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function tokens(s: string): string[] {
  return normalizeText(s)
    .split(" ")
    .filter((t) => t.length > 1 && !STOPWORDS.has(t));
}

const STOPWORDS = new Set([
  "de", "du", "des", "la", "le", "les", "et", "a", "au", "aux", "en", "pour", "avec", "sans", "un", "une",
  "the", "and", "for", "with", "of", "in", "on", "l", "d", "par", "sur",
]);

export function jaccard(a: string[], b: string[]): number {
  if (!a.length && !b.length) return 1;
  const A = new Set(a);
  const B = new Set(b);
  let inter = 0;
  for (const t of A) if (B.has(t)) inter++;
  return inter / (A.size + B.size - inter);
}

/* ------------------------------------------------------------------ */
/* Barcodes                                                            */
/* ------------------------------------------------------------------ */

/** Validate a GTIN-8/12/13/14 check digit. */
export function isValidGtin(code: string | null | undefined): boolean {
  if (!code || !/^\d{8}$|^\d{12,14}$/.test(code)) return false;
  if (/^0+$/.test(code)) return false;
  const digits = code.split("").map(Number);
  const check = digits.pop()!;
  let sum = 0;
  digits.reverse().forEach((d, i) => {
    sum += d * (i % 2 === 0 ? 3 : 1);
  });
  return (10 - (sum % 10)) % 10 === check;
}

/** Normalise a GTIN to its 13-digit form when possible (UPC-A → EAN-13). */
export function normalizeGtin(code: string | number | null | undefined): string | null {
  if (code === null || code === undefined) return null;
  const raw = String(code).replace(/\D/g, "");
  if (!raw) return null;
  let c = raw;
  if (c.length === 14 && c.startsWith("0")) c = c.slice(1);
  if (c.length === 12) c = "0" + c;
  if (c.length === 13 && isValidGtin(c) && isGlobalGtin(c)) return c;
  if (c.length === 8 && isValidGtin(c)) return c;
  if (raw.length === 14 && isValidGtin(raw)) return raw;
  return null;
}

/**
 * Reject codes that are valid checksums but not global trade item numbers:
 * restricted-circulation prefixes (02x, 04x, 2xx: in-store codes) and
 * obvious placeholders such as 1234567…, 0000…, repeated digits.
 */
export function isGlobalGtin(code: string): boolean {
  if (/^(02|04|2)/.test(code)) return false;
  if (/^(0123456|1234567|9876543)/.test(code)) return false;
  if (/^(\d)\1{6,}/.test(code)) return false;
  return true;
}

/** Find a valid GTIN embedded in free text such as a URL slug. */
export function findGtinInText(text: string | null | undefined): string | null {
  if (!text) return null;
  const matches = text.match(/(?<!\d)(\d{13}|\d{12}|\d{8})(?!\d)/g);
  if (!matches) return null;
  for (const m of matches.reverse()) {
    const g = normalizeGtin(m);
    if (g && g.length === 13) return g;
  }
  return null;
}

/** Heuristic: is the user's search query a barcode? */
export function looksLikeBarcode(q: string): boolean {
  return /^\s*\d{8,14}\s*$/.test(q);
}
