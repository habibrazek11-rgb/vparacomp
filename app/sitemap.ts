import type { MetadataRoute } from "next";
import { connection } from "next/server";
import { listBrands, listCategories, listMerchants, sitemapProducts } from "@/lib/queries/catalog";
import { safeQuery } from "@/lib/queries/safe";
import { absoluteUrl } from "@/lib/site";

/**
 * Generated at request time (never at build, which may have no database).
 * A single sitemap holds up to 45 000 products; beyond that, split it with
 * generateSitemaps().
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  await connection();
  const staticPages = ["/", "/produits", "/promotions", "/marques", "/categories", "/marchands"].map((p) => ({
    url: absoluteUrl(p),
    changeFrequency: "daily" as const,
    priority: p === "/" ? 1 : 0.8,
  }));
  const r = await safeQuery(() => Promise.all([sitemapProducts(0, 45_000), listBrands(), listCategories(), listMerchants()]));
  if (!r.ok) return staticPages;
  const [products, brands, categories, merchants] = r.data;
  return [
    ...staticPages,
    ...categories.map((c) => ({ url: absoluteUrl(`/categories/${c.slug}`), changeFrequency: "daily" as const, priority: 0.7 })),
    ...brands.map((b) => ({ url: absoluteUrl(`/marques/${b.slug}`), changeFrequency: "daily" as const, priority: 0.6 })),
    ...merchants.map((m) => ({ url: absoluteUrl(`/marchands/${m.slug}`), changeFrequency: "daily" as const, priority: 0.5 })),
    ...products.map((p) => ({ url: absoluteUrl(`/produit/${p.slug}`), lastModified: new Date(p.updated_at), changeFrequency: "daily" as const, priority: 0.6 })),
  ];
}
