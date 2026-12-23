import type { CheerioAPI } from "cheerio";
import { parsePriceToMillimes } from "../../money";
import { decodeEntities, normalizeGtin } from "../../text/normalize";
import type { Availability, OfferDraft, ScrapedOffer } from "../types";

type Json = Record<string, unknown>;

export function mapAvailability(v: unknown): Availability {
  if (v === null || v === undefined) return "unknown";
  const s = String(v).toLowerCase().replace(/^https?:\/\/schema\.org\//, "");
  if (/^(instock|in stock|in_stock|available|limitedavailability|onlineonly|instoreonly|en stock|disponible)$/.test(s)) return "in_stock";
  if (/^(outofstock|out of stock|out_of_stock|soldout|discontinued|unavailable|rupture|rupture de stock|epuise|not_available)$/.test(s)) return "out_of_stock";
  if (/^(preorder|presale|backorder|pre-order)$/.test(s)) return "preorder";
  return "unknown";
}

/** All JSON-LD objects of the page, flattened (@graph, arrays). */
export function jsonLdObjects($: CheerioAPI): Json[] {
  const out: Json[] = [];
  $('script[type="application/ld+json"]').each((_, el) => {
    const raw = $(el).text().trim();
    if (!raw) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      try {
        // Some themes emit raw control characters inside strings.
        parsed = JSON.parse(raw.replace(/[\u0000-\u001f]+/g, " "));
      } catch {
        return;
      }
    }
    const stack: unknown[] = [parsed];
    while (stack.length) {
      const x = stack.pop();
      if (Array.isArray(x)) stack.push(...x);
      else if (x && typeof x === "object") {
        const o = x as Json;
        out.push(o);
        if (Array.isArray(o["@graph"])) stack.push(...(o["@graph"] as unknown[]));
      }
    }
  });
  return out;
}

const isType = (o: Json, t: string) => {
  const ty = o["@type"];
  return Array.isArray(ty) ? ty.includes(t) : ty === t;
};

export function findProductLd($: CheerioAPI): Json | null {
  const objs = jsonLdObjects($);
  return objs.find((o) => isType(o, "Product")) ?? objs.find((o) => isType(o, "ProductGroup")) ?? null;
}

function str(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "string") return decodeEntities(v).trim() || null;
  if (typeof v === "number") return String(v);
  if (typeof v === "object" && v && "name" in (v as Json)) return str((v as Json).name);
  return null;
}

function firstImage(v: unknown): string | null {
  if (!v) return null;
  if (typeof v === "string") return v;
  if (Array.isArray(v)) return firstImage(v[0]);
  if (typeof v === "object") {
    const o = v as Json;
    return str(o.url) ?? str(o.contentUrl) ?? null;
  }
  return null;
}

function firstOffer(offers: unknown): Json | null {
  if (!offers) return null;
  if (Array.isArray(offers)) return (offers[0] as Json) ?? null;
  return offers as Json;
}

export function fromProductLd(ld: Json): OfferDraft {
  const offer = firstOffer(ld.offers);
  const price = offer ? (offer.price ?? offer.lowPrice ?? (offer.priceSpecification as Json | undefined)?.price) : null;
  const gtinRaw = ld.gtin13 ?? ld.gtin ?? ld.gtin12 ?? ld.gtin14 ?? ld.gtin8 ?? offer?.gtin13 ?? offer?.gtin;
  const shipping = offer?.shippingDetails as Json | undefined;
  const shippingRate = (Array.isArray(shipping) ? (shipping[0] as Json) : shipping)?.shippingRate as Json | undefined;
  return {
    title: str(ld.name) ?? undefined,
    brand: str(ld.brand) ?? str(ld.manufacturer),
    gtin: normalizeGtin(str(gtinRaw)),
    sku: str(ld.sku),
    manufacturerRef: str(ld.mpn),
    category: str(ld.category),
    description: str(ld.description),
    imageUrl: firstImage(ld.image),
    priceMillimes: parsePriceToMillimes(price ?? null),
    availability: mapAvailability(offer?.availability),
    shippingFeeMillimes: shippingRate ? parsePriceToMillimes(shippingRate.value ?? null) : null,
  };
}

/** OpenGraph / product meta tags. */
export function fromMeta($: CheerioAPI): OfferDraft {
  const meta = (p: string) =>
    $(`meta[property="${p}"]`).attr("content")?.trim() || $(`meta[name="${p}"]`).attr("content")?.trim() || null;
  return {
    title: meta("og:title") ?? undefined,
    brand: meta("product:brand"),
    priceMillimes: parsePriceToMillimes(meta("product:price:amount")),
    availability: mapAvailability(meta("product:availability") ?? meta("og:availability")),
    imageUrl: meta("og:image"),
    sku: meta("product:retailer_item_id"),
    description: meta("og:description") ?? meta("description"),
  };
}

/** schema.org microdata. */
export function fromMicrodata($: CheerioAPI): OfferDraft {
  const ip = (name: string) => {
    const el = $(`[itemprop="${name}"]`).first();
    if (!el.length) return null;
    return (el.attr("content") ?? el.attr("href") ?? el.text()).trim() || null;
  };
  return {
    priceMillimes: parsePriceToMillimes(ip("price")),
    gtin: normalizeGtin(ip("gtin13") ?? ip("gtin")),
    availability: mapAvailability(ip("availability")),
    brand: ip("brand"),
  };
}

/** Merge partial offers: earlier sources win, later ones fill the gaps. */
export function mergeOffer(...parts: OfferDraft[]): OfferDraft {
  const out: OfferDraft = {};
  for (const p of parts) {
    for (const [k, v] of Object.entries(p) as [keyof ScrapedOffer, unknown][]) {
      if (v === null || v === undefined || v === "") continue;
      if (k === "availability" && v === "unknown") continue;
      if (out[k] === undefined || out[k] === null || (k === "availability" && out[k] === "unknown")) {
        (out as Record<string, unknown>)[k] = v;
      }
    }
  }
  return out;
}

export function stripHtml(html: string | null | undefined, max = 4000): string | null {
  if (!html) return null;
  const text = decodeEntities(html.replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|li|h\d)>/gi, "\n").replace(/<[^>]+>/g, " "))
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();
  return text ? text.slice(0, max) : null;
}

export function absoluteUrl(url: string | null | undefined, base: string): string | null {
  if (!url) return null;
  try {
    return new URL(url, base).toString();
  } catch {
    return null;
  }
}

/** Final validation: every offer needs a title and a URL. */
export function finalizeOffer(url: string, partial: OfferDraft): ScrapedOffer | null {
  const clean = (v: string | null | undefined) => (v ? decodeEntities(v).replace(/\s+/g, " ").trim() : null);
  const title = clean(partial.title);
  if (!title) return null;
  let original = partial.originalPriceMillimes ?? null;
  const price = partial.priceMillimes ?? null;
  if (original !== null && price !== null && original <= price) original = null;
  return {
    url,
    externalId: partial.externalId?.slice(0, 512) ?? null,
    title: title.slice(0, 500),
    brand: clean(partial.brand)?.slice(0, 160) || null,
    gtin: partial.gtin ?? null,
    sku: partial.sku?.slice(0, 120) ?? null,
    manufacturerRef: partial.manufacturerRef?.slice(0, 80) ?? null,
    category: clean(partial.category)?.slice(0, 300) ?? null,
    description: partial.description ? stripHtml(partial.description) : null,
    imageUrl: partial.imageUrl ? absoluteUrl(partial.imageUrl, url) : null,
    priceMillimes: price,
    originalPriceMillimes: original,
    availability: partial.availability ?? "unknown",
    stockQuantity: partial.stockQuantity ?? null,
    variants: partial.variants ?? [],
    shippingFeeMillimes: partial.shippingFeeMillimes ?? null,
  };
}
