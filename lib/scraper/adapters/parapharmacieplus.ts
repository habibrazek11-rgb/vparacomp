import { parsePriceToMillimes } from "../../money";
import { findGtinInText, normalizeGtin } from "../../text/normalize";
import { findProductLd, finalizeOffer, fromMeta, fromMicrodata, fromProductLd, mergeOffer } from "../extract/structured";
import { sitemapsFromRobots, walkSitemaps } from "../sitemap";
import type { MerchantAdapter, OfferDraft } from "../types";
import { loadPage, offerResult, text } from "./common";

const PRODUCT_URL = /^\/a\/(\d+)\//;

export const parapharmaciePlusAdapter: MerchantAdapter = {
  key: "parapharmacieplus",
  source: "sitemap.xml + fiche produit (JSON-LD, microdonnées)",
  unsupportedFields: ["brand (déduite du titre)"],
  priceStrategy: "refetch",

  async *discover(ctx) {
    const roots = await sitemapsFromRobots(ctx, ["/sitemap.xml"]);
    let n = 0;
    for await (const e of walkSitemaps(ctx, roots, { accept: (u) => PRODUCT_URL.test(new URL(u).pathname) })) {
      yield { url: e.loc, externalId: new URL(e.loc).pathname.match(PRODUCT_URL)?.[1] ?? null, lastmod: e.lastmod };
      if (ctx.limit && ++n >= ctx.limit) return;
    }
  },

  async extract(ctx, item) {
    const page = await loadPage(ctx, item.url);
    if (!page.ok) return page.result;
    const { $ } = page;
    const ld = findProductLd($);
    if (!ld) return { kind: "skip", reason: "Pas de données produit" };
    const fromLd = fromProductLd(ld);
    // The main price block is the first <ins>/<del> pair in the product summary.
    const main = $(".single-product-info, .product-summary, main").first();
    const ins = parsePriceToMillimes(main.find("ins").first().text());
    const del = parsePriceToMillimes(main.find("del").first().text());
    const ref = $("p:contains('Référence')").first().text().replace(/.*Référence\s*:?/i, "").trim();
    const stockText = text($, ".text-green, .text-red, .stock, .availability") ?? "";

    const fromHtml: OfferDraft = {
      externalId: item.externalId ?? null,
      title: text($, "h1, h2.font-size-25"),
      priceMillimes: ins,
      originalPriceMillimes: del,
      gtin: normalizeGtin(fromLd.sku ?? null) ?? findGtinInText(ref) ?? findGtinInText(new URL(item.url).pathname),
      sku: ref || null,
      availability: /rupture|indisponible|épuisé/i.test(stockText) ? "out_of_stock" : /en stock/i.test(stockText) ? "in_stock" : "unknown",
    };
    const merged = mergeOffer({ originalPriceMillimes: del }, fromLd, fromHtml, fromMicrodata($), fromMeta($));
    if (merged.gtin && merged.sku === merged.gtin) merged.sku = merged.gtin;
    return offerResult(finalizeOffer(item.url, merged));
  },
};
