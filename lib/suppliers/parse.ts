import * as cheerio from "cheerio";
import { parsePriceToMillimes } from "../money";
import { normalizeGtin } from "../text/normalize";

/**
 * Pure helpers for wholesale supplier catalogues (no I/O, unit-tested).
 */

export interface SupplierRow {
  externalId: string;
  code: string | null;
  title: string;
  gtin: string | null;
  imageUrl: string | null;
  priceHtMillimes: number | null;
  vatPercent: number | null;
  priceTtcMillimes: number | null;
  promoBuyQty: number | null;
  promoFreeQty: number | null;
  effectiveCostMillimes: number | null;
  availability: "in_stock" | "out_of_stock" | "unknown";
  stockLimited: boolean;
}

/** "Promotion 6+1" → { buy: 6, free: 1 }. Only the free-goods formula is read. */
export function parsePromo(text: string | null | undefined): { buy: number; free: number } | null {
  if (!text) return null;
  const m = text.match(/promotion\s*(\d{1,4})\s*\+\s*(\d{1,4})/i);
  if (!m) return null;
  const buy = Number(m[1]);
  const free = Number(m[2]);
  if (!(buy > 0) || !(free > 0)) return null;
  return { buy, free };
}

/**
 * Real unit cost when buying the full formula: N paid units deliver N + M.
 * 6+1 at 10.000 → 10.000 × 6 / 7 = 8.571.
 */
export function effectiveUnitCost(unitPrice: number | null, promo: { buy: number; free: number } | null): number | null {
  if (unitPrice === null) return null;
  if (!promo) return unitPrice;
  return Math.round((unitPrice * promo.buy) / (promo.buy + promo.free));
}

/**
 * Wholesale designations are abbreviated ("CR HYDR P/S 50ML", "COMP B/30").
 * Expand the frequent abbreviations so that they compare with retail titles.
 * Applied to matching only; the original designation is kept for display.
 */
const ABBREVIATIONS: [RegExp, string][] = [
  [/\bH\.\s?ESS\b/g, "HUILE ESSENTIELLE"],
  [/\bP\/S\b/g, "PEAUX SECHES"],
  [/\bP\/G\b/g, "PEAUX GRASSES"],
  [/\bP\/N\b/g, "PEAUX NORMALES"],
  [/\bP\/M\b/g, "PEAUX MIXTES"],
  [/\bP\/SENS\b/g, "PEAUX SENSIBLES"],
  [/\bPMG\b/g, "PEAUX MIXTES A GRASSES"],
  [/\bCR\b/g, "CREME"],
  [/\bSHAMP\b/g, "SHAMPOOING"],
  [/\bSHP\b/g, "SHAMPOOING"],
  [/\bCOMP\b/g, "COMPRIMES"],
  [/\bCPS?\b/g, "COMPRIMES"],
  [/\bGELUL\b/g, "GELULES"],
  [/\bGLES?\b/g, "GELULES"],
  [/\bAMP\b/g, "AMPOULES"],
  [/\bNETT\b/g, "NETTOYANT"],
  [/\bCHVX\b/g, "CHEVEUX"],
  [/\bGRAT\b/g, "GRATUIT"],
  [/\bDEMAQ\b/g, "DEMAQUILLANT"],
  [/\bNOURR\b/g, "NOURRISSANT"],
  [/\bHYDR\b/g, "HYDRATANT"],
  [/\bINVI?\b/g, "INVISIBLE"],
  [/\bENF\b/g, "ENFANT"],
  [/\bDEO\b/g, "DEODORANT"],
  [/\bEDP\b/g, "EAU DE PARFUM"],
  [/\bEDT\b/g, "EAU DE TOILETTE"],
  [/\bVIT\b/g, "VITAMINE"],
  [/\bLRP\b/g, "LA ROCHE POSAY"],
  [/\bFL\b/g, "FLACON"],
  // Found by listing designation words that no store title uses.
  [/\bMOUSS\b/g, "MOUSSANT"],
  [/\bMICELL?\b/g, "MICELLAIRE"],
  [/\bDENTIF\b/g, "DENTIFRICE"],
  [/\bCHEVX\b/g, "CHEVEUX"],
  [/\bCHV\b/g, "CHEVEUX"],
  [/\bEDC\b/g, "EAU DE COLOGNE"],
  [/\bINHAL\b/g, "INHALATION"],
  [/\bDECONG(EST)?\b/g, "DECONGESTIONNANT"],
  [/\bDEPIG\b/g, "DEPIGMENTANT"],
  [/\bEUCALYP\b/g, "EUCALYPTUS"],
  [/\bELAST\b/g, "ELASTIQUE"],
  [/\bSUCET\b/g, "SUCETTE"],
  [/\bEFF\b/g, "EFFERVESCENT"],
  [/\bVEG\b/g, "VEGETAL"],
  [/\bVIS\b/g, "VISAGE"],
  [/\bPERMAN\b/g, "PERMANENT"],
  [/\bTRANSP\b/g, "TRANSPARENT"],
  [/\bRECHARG\b/g, "RECHARGE"],
  [/\bGELLUL\b/g, "GELULES"],
  [/\bACCOUCH(EM)?\b/g, "ACCOUCHEMENT"],
  [/\bRENEFORCEE\b/g, "RENFORCEE"],
  [/\bSFP\s?(\d)/g, "SPF$1"],
];

export function expandAbbreviations(title: string): string {
  let s = ` ${title.toUpperCase()} `;
  for (const [re, rep] of ABBREVIATIONS) s = s.replace(re, rep);
  // Designations are cut at 50 characters: "… 200M" is a truncated "200ML".
  if (title.length >= 48) s = s.replace(/(\d)\s?M\s*$/, "$1ML");
  return s.replace(/\s+/g, " ").trim();
}

/**
 * Parse the Santé Access search results table (`/recherche/`):
 * Image | Code | Désignation | (cart, data-id) | Disponibilité | Prix HT | TVA | Prix TTC | …
 */
export function parseSanteAccessCatalogue(html: string): SupplierRow[] {
  const $ = cheerio.load(html);
  const rows: SupplierRow[] = [];
  const seen = new Set<string>();
  $("#recherche-table-body > tr").each((_, tr) => {
    const td = $(tr).children("td");
    if (td.length < 8) return;
    const cart = $(td[3]).find("[data-id]").first();
    const externalId = (cart.attr("data-id") ?? "").trim();
    const title = $(td[2]).text().replace(/\s+/g, " ").trim();
    if (!externalId || !title || seen.has(externalId)) return;
    seen.add(externalId);
    const code = $(td[1]).text().trim() || null;
    const availText = $(td[4]).text().replace(/\s+/g, " ").trim();
    const promo = parsePromo(availText);
    const ht = parsePriceToMillimes($(td[5]).text().trim());
    const vatRaw = Number($(td[6]).text().trim().replace(",", "."));
    const ttc = parsePriceToMillimes($(td[7]).text().trim());
    const outOfStock = /non disponible|rupture/i.test(availText);
    const img = $(td[0]).find("img").attr("src") ?? null;
    rows.push({
      externalId,
      code,
      title,
      // Most codes are internal references; keep only checksum-valid barcodes.
      gtin: code && /^\d{8,14}$/.test(code) ? normalizeGtin(code) : null,
      imageUrl: img && /^https:\/\//.test(img) ? img : null,
      priceHtMillimes: ht,
      vatPercent: Number.isFinite(vatRaw) ? vatRaw : null,
      priceTtcMillimes: ttc,
      promoBuyQty: promo?.buy ?? null,
      promoFreeQty: promo?.free ?? null,
      effectiveCostMillimes: effectiveUnitCost(ttc, promo),
      availability: outOfStock ? "out_of_stock" : "in_stock",
      stockLimited: /stock limit/i.test(availText),
    });
  });
  return rows;
}
