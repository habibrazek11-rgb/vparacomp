import { findGtinInText } from "../../text/normalize";
import { findProductLd, finalizeOffer, fromMeta, fromMicrodata, fromProductLd, jsonLdObjects, mergeOffer } from "../extract/structured";
import { walkSitemaps } from "../sitemap";
import type { MerchantAdapter, OfferDraft } from "../types";
import { labelledGtin, loadPage, offerResult, priceFrom, text } from "./common";

export const opencartAdapter: MerchantAdapter = {
  key: "opencart",
  source: "Flux Google Sitemap OpenCart + fiche produit (JSON-LD)",
  priceStrategy: "refetch",

  async *discover(ctx) {
    const roots = [
      new URL("/index.php?route=extension/feed/google_sitemap", ctx.baseUrl).toString(),
      new URL("/index.php?route=feed/google_sitemap", ctx.baseUrl).toString(),
    ];
    let n = 0;
    for await (const e of walkSitemaps(ctx, roots, {
      // Products are the entries that carry an <image:image>; categories/pages/blog do not.
      accept: (u, entry) => Boolean(entry.hasImage) && !/\/blog\//.test(u),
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
    if (!ld) return { kind: "skip", reason: "Pas de données produit (catégorie ou page)" };
    const fromLd = fromProductLd(ld);
    // OpenCart themes put the EAN in "mpn" (sku is often empty).
    const mpnGtin = findGtinInText(String(ld.mpn ?? ""));
    const breadcrumb = jsonLdObjects($).find((o) => o["@type"] === "BreadcrumbList");
    const crumbs = Array.isArray(breadcrumb?.itemListElement)
      ? (breadcrumb!.itemListElement as { name?: string; item?: { name?: string } }[])
          .map((c) => c.name ?? c.item?.name)
          .filter((x): x is string => Boolean(x))
      : [];
    const productId = $('input[name="product_id"]').first().attr("value") ?? null;

    const fromHtml: OfferDraft = {
      externalId: productId,
      title: text($, "h1.title, h1"),
      priceMillimes: priceFrom($, ".product-info .product-price-new, .product-info .product-price"),
      originalPriceMillimes: priceFrom($, ".product-info .product-price-old"),
      category: crumbs.length > 2 ? crumbs[crumbs.length - 2] : null,
      gtin: mpnGtin ?? labelledGtin(html),
      availability: /rupture|épuisé|out of stock|pre-?order|sur commande/i.test(text($, ".product-stock, .product-info .stock") ?? "")
        ? "out_of_stock"
        : "unknown",
    };
    const merged = mergeOffer(
      { gtin: mpnGtin, manufacturerRef: mpnGtin ? null : fromLd.manufacturerRef ?? null },
      fromHtml.priceMillimes ? { priceMillimes: fromHtml.priceMillimes, originalPriceMillimes: fromHtml.originalPriceMillimes } : {},
      fromLd,
      fromHtml,
      fromMicrodata($),
      fromMeta($),
    );
    if (mpnGtin) merged.manufacturerRef = null;
    return offerResult(finalizeOffer(item.url, merged));
  },
};
