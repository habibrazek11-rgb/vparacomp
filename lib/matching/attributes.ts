import {
  coreName,
  extractPackMultiplier,
  extractShade,
  extractSize,
  extractSpf,
  extractUnitCount,
  isPromoBundle,
  normalizeText,
  tokens,
} from "../text/normalize";

export interface ProductAttributes {
  normalizedTitle: string;
  coreName: string;
  sizeValue: number | null;
  sizeUnit: string | null;
  unitCount: number | null;
  packMultiplier: number;
  isBundle: boolean;
  spf: string | null;
  shade: string | null;
}

/** Remove merchant-specific noise from a product title before display. */
export function cleanTitle(title: string): string {
  return title
    .replace(/\s+-\s+(MaPara Tunisie|Parashop|Paraland|Pharma-Shop|Tunisie Para)\s*$/i, "")
    .replace(/\(\s*DATE\s+EXP[^)]*\)/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export function deriveAttributes(title: string, brand?: string | null): ProductAttributes {
  const t = cleanTitle(title);
  const size = extractSize(t);
  return {
    normalizedTitle: normalizeText(t),
    coreName: coreName(t, brand),
    sizeValue: size?.value ?? null,
    sizeUnit: size?.unit ?? null,
    unitCount: extractUnitCount(t),
    packMultiplier: extractPackMultiplier(t),
    isBundle: isPromoBundle(t),
    spf: extractSpf(t),
    shade: extractShade(t),
  };
}

/**
 * Numbers that identify a formulation ("b3", "400", "5xp"), excluding sizes and
 * SPF (compared on their own). Only the digits are kept, so "TB30" and "TB 30"
 * or "Uvmune 400" and "Uvmune400" agree.
 */
export function identityNumbers(core: string): string[] {
  return tokens(core.replace(/\bspf\s*\d+\s*\+?/gi, " "))
    .filter((t) => /\d/.test(t) && !/^\d+(\.\d+)?(ml|g|mg|l|cl|kg)$/.test(t))
    .flatMap((t) => t.match(/\d+(?:\.\d+)?/g) ?? []);
}
