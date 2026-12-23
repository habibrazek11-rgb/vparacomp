import { env } from "../../env";
import { parsePriceToMillimes } from "../../money";
import { normalizeGtin } from "../../text/normalize";
import { listShopProducts, shopConfigured, type ShopProduct } from "../../verapara/shop";
import { findProductLd, finalizeOffer, fromMeta, fromProductLd, mergeOffer, stripHtml } from "../extract/structured";
import { sitemapsFromRobots, walkSitemaps } from "../sitemap";
import type { AdapterContext, DiscoveredItem, MerchantAdapter, OfferDraft, ScrapedOffer } from "../types";
import { loadPage, offerResult } from "./common";

/* ------------------------------------------------------------------ */
/* Public pages: JSON-LD + React Server Components payload             */
/* ------------------------------------------------------------------ */

/** Concatenate the decoded `self.__next_f.push([1,"..."])` chunks. */
export function decodeRscPayload(html: string): string {
  const out: string[] = [];
  const re = /self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    try {
      out.push(JSON.parse(m[1]) as string);
    } catch {
      /* ignore malformed chunk */
    }
  }
  return out.join("");
}

/** Extract the balanced JSON object that starts at `start` (must point at "{"). */
export function balancedJson(text: string, start: number): string | null {
  let depth = 0;
  let inStr = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (ch === "\\") i++;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

type VeraRscProduct = {
  id?: string;
  title?: string;
  slug?: string;
  price?: number;
  compareAt?: number | null;
  images?: string[];
  vendor?: string | null;
  sku?: string | null;
  barcode?: string | null;
  quantity?: number;
  trackQuantity?: boolean;
  continueSellingWhenOutOfStock?: boolean;
  category?: { name?: string } | null;
  promotion?: { price?: number; discountedPrice?: number; finalPrice?: number } | null;
};

function readRscProduct(html: string): VeraRscProduct | null {
  const payload = decodeRscPayload(html);
  const idx = payload.indexOf('"product":{');
  if (idx === -1) return null;
  const json = balancedJson(payload, idx + '"product":'.length);
  if (!json) return null;
  try {
    return JSON.parse(json) as VeraRscProduct;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Authorised API                                                      */
/* ------------------------------------------------------------------ */

/**
 * Generic mapper for the VeraPara product API. The expected response is a
 * paginated JSON list; field names are matched loosely so that the adapter
 * works with `{ data | products | items: [...] }` or a bare array.
 * Adjust `mapApiProduct` once the official API contract is provided.
 */
type ApiProduct = Record<string, unknown>;

function pick<T = unknown>(o: ApiProduct, ...keys: string[]): T | undefined {
  for (const k of keys) {
    const v = k.split(".").reduce<unknown>((acc, part) => (acc && typeof acc === "object" ? (acc as ApiProduct)[part] : undefined), o);
    if (v !== undefined && v !== null && v !== "") return v as T;
  }
  return undefined;
}

export function mapApiProduct(p: ApiProduct, baseUrl: string): ScrapedOffer | null {
  const slug = pick<string>(p, "slug", "handle");
  const url = pick<string>(p, "url", "permalink") ?? (slug ? new URL(`/products/${slug}`, baseUrl).toString() : null);
  if (!url) return null;
  const qty = pick<number>(p, "quantity", "stock", "inventory");
  const inStock = pick<boolean>(p, "inStock", "available", "is_in_stock");
  const brand = pick<string | { name?: string }>(p, "brand", "vendor", "manufacturer");
  const category = pick<string | { name?: string }>(p, "category", "categoryName");
  const images = pick<unknown>(p, "images", "image", "imageUrl");
  return finalizeOffer(url, {
    externalId: String(pick(p, "id", "productId") ?? slug ?? url),
    title: pick<string>(p, "title", "name") ?? "",
    brand: typeof brand === "string" ? brand : brand?.name ?? null,
    gtin: normalizeGtin(pick<string>(p, "barcode", "ean", "ean13", "gtin") ?? null),
    sku: pick<string>(p, "sku", "reference") ?? null,
    category: typeof category === "string" ? category : category?.name ?? null,
    imageUrl: Array.isArray(images) ? String(images[0] ?? "") || null : typeof images === "string" ? images : null,
    description: stripHtml(pick<string>(p, "description") ?? null),
    priceMillimes: parsePriceToMillimes(pick(p, "price", "salePrice", "finalPrice") ?? null),
    originalPriceMillimes: parsePriceToMillimes(pick(p, "compareAt", "compareAtPrice", "originalPrice", "oldPrice") ?? null),
    availability:
      inStock === true || (typeof qty === "number" && qty > 0) ? "in_stock" : inStock === false || qty === 0 ? "out_of_stock" : "unknown",
    stockQuantity: typeof qty === "number" ? qty : null,
  });
}

function apiConfigured() {
  const e = env();
  return Boolean(e.VERAPARA_API_URL && e.VERAPARA_API_KEY);
}

async function* discoverFromApi(ctx: AdapterContext): AsyncGenerator<DiscoveredItem> {
  const e = env();
  let page = 1;
  let n = 0;
  for (;;) {
    const url = new URL(e.VERAPARA_API_URL!);
    url.searchParams.set("page", String(page));
    url.searchParams.set("limit", "100");
    const { data } = await ctx.http.getJson<unknown>(url.toString(), {
      skipRobots: true, // authorised access with credentials
      headers: { authorization: `Bearer ${e.VERAPARA_API_KEY}` },
    });
    const list = (Array.isArray(data) ? data : ((data as ApiProduct).data ?? (data as ApiProduct).products ?? (data as ApiProduct).items)) as
      | ApiProduct[]
      | undefined;
    if (!Array.isArray(list) || list.length === 0) break;
    for (const p of list) {
      const offer = mapApiProduct(p, ctx.baseUrl);
      if (!offer) continue;
      yield { url: offer.url, externalId: offer.externalId, payload: offer };
      if (ctx.limit && ++n >= ctx.limit) return;
    }
    const totalPages = Number(pick(data as ApiProduct, "totalPages", "meta.totalPages", "pagination.pages", "meta.last_page") ?? 0);
    if (totalPages && page >= totalPages) break;
    if (!totalPages && list.length < 100) break;
    page++;
  }
}

/* ------------------------------------------------------------------ */
/* Shop database (VERAPARA_DATABASE_URL): preferred source             */
/* ------------------------------------------------------------------ */

export function offerFromShop(p: ShopProduct, baseUrl: string): ScrapedOffer | null {
  return finalizeOffer(new URL(`/products/${p.slug}`, baseUrl).toString(), {
    externalId: p.id,
    title: p.title,
    brand: p.vendor,
    gtin: normalizeGtin(p.barcode),
    sku: p.sku,
    category: p.category,
    imageUrl: p.imageUrl,
    // What a customer pays today: the live promotion applies on top of "price".
    priceMillimes: p.effectivePriceMillimes,
    originalPriceMillimes: p.promoPercent ? p.priceMillimes : p.compareAtMillimes,
    availability: p.inStock ? "in_stock" : "out_of_stock",
    stockQuantity: p.quantity,
  });
}

async function* discoverFromShop(ctx: AdapterContext): AsyncGenerator<DiscoveredItem> {
  const list = await listShopProducts();
  ctx.log("info", `Base boutique VeraPara : ${list.length} produits publiés`);
  let n = 0;
  for (const p of list) {
    const offer = offerFromShop(p, ctx.baseUrl);
    if (!offer) continue;
    yield { url: offer.url, externalId: offer.externalId, payload: offer };
    if (ctx.limit && ++n >= ctx.limit) return;
  }
}

export const veraparaAdapter: MerchantAdapter = {
  key: "verapara",
  get source() {
    if (shopConfigured()) return "Base de données de la boutique VeraPara (VERAPARA_DATABASE_URL)";
    return apiConfigured()
      ? "API produits VeraPara autorisée (VERAPARA_API_URL)"
      : "Pages produits publiques (sitemap.xml, JSON-LD, données de page) — API autorisée non configurée";
  },
  get unsupportedFields() {
    return shopConfigured() || apiConfigured() ? [] : ["gtin", "brand", "sku (non publiés sur les pages publiques)"];
  },
  get priceStrategy() {
    return shopConfigured() || apiConfigured() ? ("rediscover" as const) : ("refetch" as const);
  },

  async *discover(ctx) {
    if (shopConfigured()) {
      yield* discoverFromShop(ctx);
      return;
    }
    if (apiConfigured()) {
      ctx.log("info", "Utilisation de l'API VeraPara autorisée");
      yield* discoverFromApi(ctx);
      return;
    }
    ctx.log("warn", "VERAPARA_API_URL / VERAPARA_API_KEY absents : lecture des pages publiques (codes-barres indisponibles)");
    const roots = await sitemapsFromRobots(ctx, ["/sitemap.xml"]);
    let n = 0;
    for await (const e of walkSitemaps(ctx, roots, { accept: (u) => /^\/products\/[^/]+$/.test(new URL(u).pathname) })) {
      yield { url: e.loc, externalId: new URL(e.loc).pathname.split("/").pop() ?? null, lastmod: e.lastmod };
      if (ctx.limit && ++n >= ctx.limit) return;
    }
  },

  async extract(ctx, item) {
    if (item.payload) return { kind: "offer", offer: item.payload };
    const page = await loadPage(ctx, item.url);
    if (!page.ok) return page.result;
    const { $, html } = page;
    const ld = findProductLd($);
    const rsc = readRscProduct(html);
    if (!ld && !rsc) return { kind: "skip", reason: "Pas de données produit" };
    const promoPrice = rsc?.promotion ? (rsc.promotion.finalPrice ?? rsc.promotion.discountedPrice ?? rsc.promotion.price) : undefined;
    const fromRsc: OfferDraft = rsc
      ? {
          externalId: rsc.id ?? null,
          title: rsc.title,
          priceMillimes: parsePriceToMillimes(promoPrice ?? rsc.price ?? null),
          originalPriceMillimes: parsePriceToMillimes(rsc.compareAt ?? (promoPrice ? rsc.price : null) ?? null),
          brand: rsc.vendor ?? null,
          sku: rsc.sku ?? null,
          gtin: normalizeGtin(rsc.barcode ?? null),
          category: rsc.category?.name ?? null,
          imageUrl: rsc.images?.[0] ?? null,
          stockQuantity: rsc.trackQuantity ? (rsc.quantity ?? null) : null,
          availability:
            rsc.trackQuantity && (rsc.quantity ?? 0) <= 0 && !rsc.continueSellingWhenOutOfStock ? "out_of_stock" : "unknown",
        }
      : {};
    const merged = mergeOffer(fromRsc, ld ? fromProductLd(ld) : {}, fromMeta($));
    return offerResult(finalizeOffer(item.url, merged));
  },
};
