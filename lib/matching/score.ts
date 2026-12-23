import { jaccard, tokens } from "../text/normalize";
import { identityNumbers, type ProductAttributes } from "./attributes";

export interface Comparable extends ProductAttributes {
  brandId: number | null;
  gtin: string | null;
}

export interface MatchScore {
  score: number;
  /** Hard conflicts: the two items must never be merged automatically. */
  conflicts: string[];
  reasons: string[];
}

/** pg_trgm-compatible trigram similarity (used for unit tests and re-scoring). */
export function trigramSimilarity(a: string, b: string): number {
  const grams = (s: string) => {
    const set = new Set<string>();
    for (const w of s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean)) {
      const p = `  ${w} `;
      for (let i = 0; i < p.length - 2; i++) set.add(p.slice(i, i + 3));
    }
    return set;
  };
  const A = grams(a);
  const B = grams(b);
  if (!A.size && !B.size) return 1;
  let inter = 0;
  for (const g of A) if (B.has(g)) inter++;
  return inter / (A.size + B.size - inter);
}

function sameSize(a: Comparable, b: Comparable): boolean | null {
  if (a.sizeValue === null || b.sizeValue === null) return null;
  if (a.sizeUnit !== b.sizeUnit) return false;
  return Math.abs(a.sizeValue - b.sizeValue) <= Math.max(0.5, a.sizeValue * 0.01);
}

/**
 * Compare a merchant offer with a canonical product. The score combines
 * trigram and token similarity of the core names with brand agreement;
 * differences in size, SPF, quantity, pack or shade are hard conflicts.
 */
export function scoreMatch(offer: Comparable, product: Comparable, dbTrigram?: number): MatchScore {
  const conflicts: string[] = [];
  const reasons: string[] = [];

  if (offer.gtin && product.gtin && offer.gtin !== product.gtin) conflicts.push("codes-barres différents");
  if (offer.brandId && product.brandId && offer.brandId !== product.brandId) conflicts.push("marques différentes");

  const size = sameSize(offer, product);
  if (size === false) conflicts.push(`contenances différentes (${offer.sizeValue}${offer.sizeUnit} / ${product.sizeValue}${product.sizeUnit})`);
  if ((offer.sizeValue === null) !== (product.sizeValue === null)) reasons.push("contenance absente d'un côté");

  // "SPF50" and "SPF50+" are written interchangeably by stores; compare the protection value.
  const spfValue = (v: string | null | undefined) => (v ?? "").replace(/\+$/, "");
  if (spfValue(offer.spf) !== spfValue(product.spf)) conflicts.push(`SPF différents (${offer.spf ?? "aucun"} / ${product.spf ?? "aucun"})`);
  if (offer.unitCount && product.unitCount && offer.unitCount !== product.unitCount)
    conflicts.push(`quantités différentes (${offer.unitCount} / ${product.unitCount})`);
  if (offer.packMultiplier !== product.packMultiplier)
    conflicts.push(`lots différents (x${offer.packMultiplier} / x${product.packMultiplier})`);
  if (offer.isBundle !== product.isBundle) conflicts.push("coffret / offre promotionnelle d'un seul côté");
  if (offer.shade && product.shade && offer.shade !== product.shade) conflicts.push(`teintes différentes (${offer.shade} / ${product.shade})`);
  else if (Boolean(offer.shade) !== Boolean(product.shade)) reasons.push("teinte précisée d'un seul côté");

  const numA = identityNumbers(offer.coreName).sort().join(",");
  const numB = identityNumbers(product.coreName).sort().join(",");
  if (numA !== numB) conflicts.push(`références numériques différentes (${numA || "—"} / ${numB || "—"})`);

  const trigram = dbTrigram ?? trigramSimilarity(offer.coreName, product.coreName);
  const tok = jaccard(tokens(offer.coreName), tokens(product.coreName));
  const brand = offer.brandId && product.brandId ? (offer.brandId === product.brandId ? 1 : 0) : 0.6;
  let score = 0.5 * trigram + 0.35 * tok + 0.15 * brand;
  if (size === true) score = Math.min(1, score + 0.05);
  if (size === null) score -= 0.05;
  if (reasons.includes("teinte précisée d'un seul côté")) score -= 0.08;

  reasons.unshift(`similarité ${Math.round(trigram * 100)} %`, `mots communs ${Math.round(tok * 100)} %`);
  if (brand === 1) reasons.push("même marque");
  if (size === true) reasons.push("même contenance");
  return { score: Math.max(0, Math.min(1, score)), conflicts, reasons };
}
