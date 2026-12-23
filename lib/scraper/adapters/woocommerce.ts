import type { CheerioAPI } from "cheerio";
import type { ScrapedVariant } from "../../db/schema";
import { minorUnitsToMillimes, parsePriceToMillimes } from "../../money";
import { normalizeGtin } from "../../text/normalize";
import { findProductLd, finalizeOffer, fromMeta, fromMicrodata, fromProductLd, mergeOffer, stripHtml } from "../extract/structured";
import { sitemapsFromRobots, walkSitemaps } from "../sitemap";
import type { MerchantAdapter, OfferDraft, ScrapedOffer } from "../types";
import { cleanBrand, labelledGtin, loadPage, offerResult, text } from "./common";

/* ------------------------------------------------------------------ */
/* Product pages (used when the Store API is restricted)               */
/* ------------------------------------------------------------------ */

type WcVariation = {
  variation_id?: number;
  sku?: string;
  display_price?: number;
  display_regular_price?: number;
  is_in_stock?: boolean;
  attributes?: Record<string, string>;
  _gtin?: string;
  global_unique_id?: string;
};

function variationsFrom($: CheerioAPI): ScrapedVariant[] {
  const raw = $("form.variations_form").attr("data-product_variations");
  if (!raw || raw === "false") return [];
  try {
    const list = JSON.parse(raw) as WcVariation[];
    return list.slice(0, 60).map((v) => {
      const attrs = Object.fromEntries(
        Object.entries(v.attributes ?? {}).map(([k, val]) => [k.replace(/^attribute_(pa_)?/, ""), String(val)]),
      );
      return {
        label: Object.values(attrs).filter(Boolean).join(" / ") || `#${v.variation_id}`,
        attributes: attrs,
        priceMillimes: parsePriceToMillimes(v.display_price ?? null),
        available: v.is_in_stock ?? null,
        sku: v.sku || null,
        gtin: normalizeGtin(v.global_unique_id ?? v._gtin ?? null),
      };
    });
  } catch {
    return [];
  }
}

export const woocommercePagesAdapter: MerchantAdapter = {
  key: "woocommerce-pages",
  source: "Sitemaps produits WordPress + fiche produit (JSON-LD Rank Math/Yoast, variations WooCommerce)",
  priceStrategy: "refetch",

  async *discover(ctx) {
    const roots = await sitemapsFromRobots(ctx, ["/sitemap_index.xml", "/product-sitemap.xml"]);
    let n = 0;
    for await (const e of walkSitemaps(ctx, roots, {
      followIndex: (u) => /product-sitemap/i.test(u),
      accept: (u) => /\/(produit|product|shop|boutique)\/[^/]+\/?$/.test(new URL(u).pathname),
    })) {
      yield { url: e.loc, lastmod: e.lastmod };
      if (ctx.limit && ++n >= ctx.limit) return;
    }
  },

  async extract(ctx, item) {
    const page = await loadPage(ctx, item.url);
    if (!page.ok) return page.result;
    const { $, html } = page;
    const ld = findProductLd($);
    if (!ld && !$(".product_title").length) return { kind: "skip", reason: "Page non produit" };

    const summary = $(".summary, .product-summary, .entry-summary").first();
    const priceBlock = summary.find("p.price, .price").first();
    const sale = parsePriceToMillimes(priceBlock.find("ins .amount, ins bdi").first().text());
    const regular = parsePriceToMillimes(priceBlock.find("del .amount, del bdi").first().text());
    const single = parsePriceToMillimes(priceBlock.find(".amount, bdi").first().text());
    const shortlink = $('link[rel="shortlink"]').attr("href") ?? "";
    const postId = shortlink.match(/[?&]p=(\d+)/)?.[1] ?? $('[name="add-to-cart"]').attr("value") ?? null;

    const fromHtml: OfferDraft = {
      externalId: postId,
      title: text($, ".product_title, h1"),
      priceMillimes: sale ?? single,
      originalPriceMillimes: regular,
      sku: text($, ".sku"),
      category: $(".posted_in a").map((_, a) => $(a).text().trim()).get().join(" > ") || null,
      brand: $('meta[property="product:brand"]').attr("content") ?? text($, ".pwb-single-product-brands a, .product-brand a, .brand a"),
      gtin: labelledGtin(html),
      availability: $(".stock.out-of-stock").length ? "out_of_stock" : $(".stock.in-stock").length ? "in_stock" : "unknown",
    };

    const fromLd = ld ? fromProductLd(ld) : {};
    // Sale price from the page wins over JSON-LD (some SEO plugins publish the regular price).
    const merged = mergeOffer({ priceMillimes: sale, originalPriceMillimes: regular }, fromLd, fromHtml, fromMicrodata($), fromMeta($));
    if (merged.category) merged.category = merged.category.replace(/&gt;/g, ">");
    merged.brand = cleanBrand(merged.brand, [new URL(ctx.baseUrl).hostname.replace(/^www\./, "").split(".")[0], "mapara", "maparatunisie"]);
    if (merged.title) merged.title = merged.title.replace(/\s+-\s+MaPara Tunisie$/i, "");
    merged.variants = variationsFrom($);
    return offerResult(finalizeOffer(item.url, merged));
  },
};

/* ------------------------------------------------------------------ */
/* WooCommerce Store API (public, read-only)                           */
/* ------------------------------------------------------------------ */

type StoreApiProduct = {
  id: number;
  name: string;
  permalink: string;
  sku?: string;
  type?: string;
  short_description?: string;
  description?: string;
  on_sale?: boolean;
  prices?: {
    price?: string;
    regular_price?: string;
    sale_price?: string;
    currency_minor_unit?: number;
    price_range?: { min_amount?: string; max_amount?: string } | null;
  };
  images?: { src?: string }[];
  categories?: { name: string; slug: string }[];
  brands?: { name: string }[];
  attributes?: { name: string; terms?: { name: string }[]; has_variations?: boolean }[];
  variations?: { id: number; attributes?: { name: string; value: string }[] }[];
  is_in_stock?: boolean;
  is_on_backorder?: boolean;
  is_purchasable?: boolean;
  low_stock_remaining?: number | null;
};

const PROMO_CATEGORY = /destockage|promo|soldes|black|offre|nouveaut|best|top|vente/i;

export function storeApiToOffer(p: StoreApiProduct): ScrapedOffer | null {
  const mu = p.prices?.currency_minor_unit ?? 3;
  const range = p.prices?.price_range;
  const price = minorUnitsToMillimes(range?.min_amount ?? p.prices?.price ?? null, mu);
  const regular = minorUnitsToMillimes(p.prices?.regular_price ?? null, mu);
  const cats = (p.categories ?? []).map((c) => c.name.trim());
  const category = cats.find((c) => !PROMO_CATEGORY.test(c)) ?? cats[0] ?? null;
  const variants: ScrapedVariant[] = (p.variations ?? []).slice(0, 60).map((v) => {
    const attrs = Object.fromEntries((v.attributes ?? []).map((a) => [a.name, a.value]));
    return { label: Object.values(attrs).join(" / ") || `#${v.id}`, attributes: attrs };
  });
  return finalizeOffer(p.permalink, {
    externalId: String(p.id),
    title: p.name,
    brand: p.brands?.[0]?.name ?? null,
    sku: p.sku || null,
    gtin: normalizeGtin(p.sku ?? null),
    category,
    description: stripHtml(p.short_description || p.description || null),
    imageUrl: p.images?.[0]?.src ?? null,
    priceMillimes: price,
    originalPriceMillimes: regular && price && regular > price ? regular : null,
    availability: p.is_in_stock ? "in_stock" : p.is_on_backorder ? "preorder" : "out_of_stock",
    stockQuantity: p.low_stock_remaining ?? null,
    variants,
  });
}

export const woocommerceStoreApiAdapter: MerchantAdapter = {
  key: "woocommerce-store-api",
  source: "API publique WooCommerce Store (/wp-json/wc/store/v1/products)",
  unsupportedFields: ["gtin"],
  priceStrategy: "rediscover",

  async *discover(ctx) {
    const perPage = 100;
    let page = 1;
    let totalPages = 1;
    let n = 0;
    do {
      const url = new URL(`/wp-json/wc/store/v1/products?per_page=${perPage}&page=${page}`, ctx.baseUrl).toString();
      const { data, res } = await ctx.http.getJson<StoreApiProduct[]>(url);
      totalPages = Number(res.headers["x-wp-totalpages"] ?? totalPages) || totalPages;
      if (page === 1) ctx.log("info", `Store API : ${res.headers["x-wp-total"] ?? "?"} produits sur ${totalPages} pages`);
      if (!Array.isArray(data) || data.length === 0) break;
      for (const p of data) {
        const offer = storeApiToOffer(p);
        if (!offer) continue;
        yield { url: offer.url, externalId: offer.externalId, payload: offer };
        if (ctx.limit && ++n >= ctx.limit) return;
      }
      page++;
    } while (page <= totalPages);
  },

  async extract(ctx, item) {
    if (item.payload) return { kind: "offer", offer: item.payload };
    // Single URL (retry / targeted refresh): look the product up by slug.
    const slug = new URL(item.url).pathname.split("/").filter(Boolean).pop();
    if (!slug) return { kind: "skip", reason: "URL sans identifiant produit" };
    const url = new URL(`/wp-json/wc/store/v1/products?slug=${encodeURIComponent(slug)}`, ctx.baseUrl).toString();
    const { data } = await ctx.http.getJson<StoreApiProduct[]>(url);
    const p = Array.isArray(data) ? data[0] : undefined;
    if (!p) return { kind: "gone", reason: "Produit absent de l'API" };
    return offerResult(storeApiToOffer(p));
  },
};
