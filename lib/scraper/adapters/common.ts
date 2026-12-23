import * as cheerio from "cheerio";
import type { CheerioAPI } from "cheerio";
import { HttpError } from "../http";
import type { AdapterContext, ExtractResult, ScrapedOffer } from "../types";
import { findGtinInText } from "../../text/normalize";
import { parsePriceToMillimes } from "../../money";

export type PageResult = { ok: true; $: CheerioAPI; html: string; finalUrl: string } | { ok: false; result: ExtractResult };

/** Fetch and parse a product page, mapping 404/410 to "gone". */
export async function loadPage(ctx: AdapterContext, url: string): Promise<PageResult> {
  try {
    const res = await ctx.http.get(url);
    if (!/html|xml/i.test(res.contentType) && res.contentType) {
      return { ok: false, result: { kind: "skip", reason: `Type de contenu inattendu : ${res.contentType}` } };
    }
    return { ok: true, $: cheerio.load(res.body), html: res.body, finalUrl: res.url };
  } catch (err) {
    if (err instanceof HttpError && (err.status === 404 || err.status === 410)) {
      return { ok: false, result: { kind: "gone", reason: `HTTP ${err.status}` } };
    }
    throw err;
  }
}

/** Text of the first matching element, whitespace-collapsed. */
export function text($: CheerioAPI, selector: string): string | null {
  const t = $(selector).first().text().replace(/\s+/g, " ").trim();
  return t || null;
}

export function priceFrom($: CheerioAPI, selector: string): number | null {
  return parsePriceToMillimes(text($, selector));
}

/** Barcode printed on the page next to an "EAN" / "Code barre" label. */
export function labelledGtin(html: string): string | null {
  const m = html.match(/(?:EAN(?:-?13)?|GTIN|Code[- ]barres?|Code EAN)\s*(?:<[^>]+>\s*)*[:：]?\s*(?:<[^>]+>\s*)*(\d{8,14})/i);
  return m ? findGtinInText(m[1]) : null;
}

/** Ignore brand values that are just the store's own name. */
export function cleanBrand(brand: string | null | undefined, merchantNames: string[]): string | null {
  if (!brand) return null;
  const b = brand.trim();
  if (!b) return null;
  const n = b.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (merchantNames.some((m) => m.toLowerCase().replace(/[^a-z0-9]/g, "") === n)) return null;
  return b;
}

export function offerResult(offer: ScrapedOffer | null, reason = "Aucune donnée produit trouvée"): ExtractResult {
  return offer ? { kind: "offer", offer } : { kind: "skip", reason };
}
