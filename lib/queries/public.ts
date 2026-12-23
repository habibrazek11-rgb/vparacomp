import "server-only";
import { cacheLife, cacheTag } from "next/cache";
import * as catalog from "./catalog";
import type { CatalogFilters } from "./catalog";

/**
 * Cached public catalogue reads. Prices are refreshed by the background
 * worker (a separate process), so time-based revalidation is used: the
 * "minutes" profile serves cached data and refreshes it every minute.
 * Errors are never cached (they propagate to safeQuery).
 */

export async function cachedStats() {
  "use cache";
  cacheLife("minutes");
  cacheTag("catalog");
  return catalog.getCatalogStats();
}

export async function cachedProductList(kind: "promotions" | "recent" | "compared", limit = 8) {
  "use cache";
  cacheLife("minutes");
  cacheTag("catalog");
  return catalog.getProductList(kind, limit);
}

export async function cachedSearch(filters: CatalogFilters, perPage = 24) {
  "use cache";
  cacheLife("minutes");
  cacheTag("catalog");
  return catalog.searchProducts(filters, perPage);
}

export async function cachedProduct(slug: string) {
  "use cache";
  cacheLife("minutes");
  cacheTag("catalog", `product:${slug}`);
  return catalog.getProductBySlug(slug);
}

export async function cachedPriceHistory(productId: number, days = 180) {
  "use cache";
  cacheLife("minutes");
  cacheTag("catalog");
  return catalog.getPriceHistory(productId, days);
}

export async function cachedSimilar(productId: number, brandSlug: string | null) {
  "use cache";
  cacheLife("hours");
  cacheTag("catalog");
  return catalog.getSimilarProducts(productId, brandSlug);
}

export async function cachedBrands() {
  "use cache";
  cacheLife("hours");
  cacheTag("catalog");
  return catalog.listBrands();
}

export async function cachedBrand(slug: string) {
  "use cache";
  cacheLife("hours");
  cacheTag("catalog");
  return catalog.getBrand(slug);
}

export async function cachedCategories() {
  "use cache";
  cacheLife("hours");
  cacheTag("catalog");
  return catalog.listCategories();
}

export async function cachedCategory(slug: string) {
  "use cache";
  cacheLife("hours");
  cacheTag("catalog");
  return catalog.getCategory(slug);
}

export async function cachedTopBrands(limit = 12) {
  "use cache";
  cacheLife("hours");
  cacheTag("catalog");
  return catalog.getTopBrands(limit);
}

export async function cachedMerchants() {
  "use cache";
  cacheLife("minutes");
  cacheTag("catalog");
  return catalog.listMerchants();
}

export async function cachedMerchant(slug: string) {
  "use cache";
  cacheLife("minutes");
  cacheTag("catalog");
  return catalog.getMerchant(slug);
}

export async function cachedStaleAfterHours() {
  "use cache";
  cacheLife("hours");
  cacheTag("settings");
  return catalog.getStaleAfterHours();
}
