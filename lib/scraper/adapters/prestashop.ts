import type { CheerioAPI } from "cheerio";
import type { ScrapedVariant } from "../../db/schema";
import { parsePriceToMillimes } from "../../money";
import { findGtinInText, normalizeGtin } from "../../text/normalize";
import { findProductLd, finalizeOffer, fromMeta, fromMicrodata, fromProductLd, mapAvailability, mergeOffer } from "../extract/structured";
import { sitemapsFromRobots, walkSitemaps } from "../sitemap";
import type { MerchantAdapter, OfferDraft } from "../types";
import { cleanBrand, labelledGtin, loadPage, offerResult, priceFrom, text } from "./common";

/** PrestaShop 1.7/8 product URLs end with "/<id>-<slug>.html". */
const PRODUCT_URL = /\/(\d+)(?:-\d+)?-[^/]+\.html$/;

type PsProduct = {
  id_product?: number | string;
  name?: string;
  reference?: string;
  ean13?: string;
  upc?: string;
  mpn?: string;
  price_amount?: number;
  price_without_reduction?: number | string;
  regular_price_amount?: number;
  has_discount?: boolean;
  quantity?: number;
  availability?: string;
  available_for_order?: string | number;
  category_name?: string;
  description_short?: string;
  cover?: { large?: { url?: string }; bySize?: Record<string, { url?: string }> };
  id_manufacturer?: number | string;
  manufacturer_name?: string;
};

function readDataProduct($: CheerioAPI): PsProduct | null {
  const raw = $("[data-product]").first().attr("data-product");
  if (!raw) return null;
  try {
    return JSON.parse(raw) as PsProduct;
  } catch {
    return null;
  }
}

/** dataLayer "item_brand" emitted by several PrestaShop GA4 modules. */
function dataLayerBrand(html: string): string | null {
  const m = html.match(/"item_brand"\s*:\s*"([^"]{1,80})"/);
  return m ? m[1] : null;
}

function variantsFrom($: CheerioAPI): ScrapedVariant[] {
  const out: ScrapedVariant[] = [];
  $(".product-variants .product-variants-item").each((_, group) => {
    const name = $(group).find(".control-label").first().text().replace(/\s+/g, " ").trim().replace(/:$/, "");
    $(group)
      .find("select option, input[type=radio]")
      .each((__, opt) => {
        const label =
          $(opt).is("option") ? $(opt).text().trim() : ($(opt).attr("title") ?? $(opt).next().text().trim() ?? "");
        if (label) out.push({ label: name ? `${name}: ${label}` : label, attributes: name ? { [name]: label } : undefined });
      });
  });
  return out.slice(0, 50);
}

export const prestashopAdapter: MerchantAdapter = {
  key: "prestashop",
  source: "Sitemap PrestaShop + fiche produit (data-product JSON, JSON-LD, microdonnées)",
  priceStrategy: "refetch",

  async *discover(ctx) {
    const roots = await sitemapsFromRobots(ctx, ["/1_index_sitemap.xml", "/sitemap.xml"]);
    let n = 0;
    for await (const e of walkSitemaps(ctx, roots, {
      // Arabic duplicates of the French catalogue are skipped.
      followIndex: (u) => !/_ar_\d+_sitemap/i.test(u),
      accept: (u) => PRODUCT_URL.test(new URL(u).pathname),
    })) {
      const id = new URL(e.loc).pathname.match(PRODUCT_URL)?.[1] ?? null;
      yield { url: e.loc, externalId: id, lastmod: e.lastmod };
      if (ctx.limit && ++n >= ctx.limit) return;
    }
  },

  async extract(ctx, item) {
    const page = await loadPage(ctx, item.url);
    if (!page.ok) return page.result;
    const { $, html } = page;
    if (!$("body#product").length && !$('[data-product]').length && !findProductLd($)) {
      return { kind: "skip", reason: "Page non produit" };
    }
    const dp = readDataProduct($) ?? {};
    const ld = findProductLd($);
    const merchantNames = [new URL(ctx.baseUrl).hostname.replace(/^www\./, "").split(".")[0]];

    const fromDp: OfferDraft = {
      externalId: dp.id_product ? String(dp.id_product) : item.externalId ?? null,
      title: dp.name,
      manufacturerRef: dp.mpn || dp.reference || null,
      sku: dp.reference || null,
      gtin: normalizeGtin(dp.ean13) ?? normalizeGtin(dp.upc),
      category: dp.category_name ?? null,
      description: dp.description_short ?? null,
      imageUrl: dp.cover?.large?.url ?? dp.cover?.bySize?.large_default?.url ?? null,
      priceMillimes: parsePriceToMillimes(dp.price_amount ?? null),
      originalPriceMillimes: dp.has_discount ? parsePriceToMillimes(dp.price_without_reduction ?? dp.regular_price_amount ?? null) : null,
      availability:
        dp.availability === "unavailable" || (typeof dp.quantity === "number" && dp.quantity <= 0 && dp.availability !== "available")
          ? "out_of_stock"
          : mapAvailability(dp.availability),
      stockQuantity: typeof dp.quantity === "number" ? dp.quantity : null,
      brand: dp.manufacturer_name ?? null,
    };

    const fromHtml: OfferDraft = {
      title: text($, "h1"),
      priceMillimes: priceFrom($, ".product-prices .current-price [itemprop=price], .product-prices .current-price-value, .product-prices .current-price span"),
      originalPriceMillimes: priceFrom($, ".product-prices .regular-price, .product-discount .regular-price"),
      brand:
        $(".product-manufacturer img").attr("alt")?.trim() ||
        text($, ".product-manufacturer a") ||
        dataLayerBrand(html),
      gtin: labelledGtin(html) ?? findGtinInText(new URL(item.url).pathname),
      availability: $("#product-availability .product-unavailable, .product-unavailable").length ? "out_of_stock" : "unknown",
    };

    const merged = mergeOffer(fromDp, ld ? fromProductLd(ld) : {}, fromMicrodata($), fromHtml, fromMeta($));
    merged.brand = cleanBrand(merged.brand, merchantNames);
    if (merged.availability === "unknown" && merged.priceMillimes) merged.availability = $(".add-to-cart:not([disabled])").length ? "in_stock" : "unknown";
    merged.variants = variantsFrom($);
    return offerResult(finalizeOffer(item.url, merged));
  },
};
