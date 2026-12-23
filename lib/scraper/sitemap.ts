import * as cheerio from "cheerio";
import type { AdapterContext } from "./types";

export interface SitemapEntry {
  loc: string;
  lastmod?: string;
  /** Entry carries <image:image> (OpenCart and others list products with images). */
  hasImage?: boolean;
}

/** Parse a sitemap or sitemap index (handles CDATA and namespaces). */
export function parseSitemap(xml: string): { type: "index" | "urlset"; entries: SitemapEntry[] } {
  const $ = cheerio.load(xml, { xml: { xmlMode: true } });
  const isIndex = $("sitemapindex").length > 0;
  const entries: SitemapEntry[] = [];
  $(isIndex ? "sitemap" : "url").each((_, el) => {
    const loc = $(el).children("loc").first().text().trim();
    if (!loc) return;
    const lastmod = $(el).children("lastmod").first().text().trim() || undefined;
    const hasImage = $(el).children("image\\:image").length > 0;
    entries.push({ loc, lastmod, hasImage });
  });
  return { type: isIndex ? "index" : "urlset", entries };
}

/**
 * Walk a sitemap tree and yield page URLs that match `accept`.
 * `followIndex` filters which child sitemaps are fetched.
 */
export async function* walkSitemaps(
  ctx: AdapterContext,
  roots: string[],
  opts: { accept: (url: string, entry: SitemapEntry) => boolean; followIndex?: (url: string) => boolean; maxSitemaps?: number },
): AsyncGenerator<SitemapEntry> {
  const queue = [...roots];
  const seenSitemaps = new Set<string>();
  const seenUrls = new Set<string>();
  let fetched = 0;
  while (queue.length) {
    const sm = queue.shift()!;
    if (seenSitemaps.has(sm)) continue;
    seenSitemaps.add(sm);
    if (opts.maxSitemaps && fetched >= opts.maxSitemaps) break;
    fetched++;
    let body: string;
    try {
      body = (await ctx.http.get(sm, { accept: "application/xml,text/xml;q=0.9,*/*;q=0.5" })).body;
    } catch (err) {
      ctx.log("warn", `Sitemap inaccessible : ${(err as Error).message}`, { url: sm });
      continue;
    }
    const parsed = parseSitemap(body);
    if (parsed.type === "index") {
      for (const e of parsed.entries) if (!opts.followIndex || opts.followIndex(e.loc)) queue.push(e.loc);
      continue;
    }
    ctx.log("debug", `Sitemap lu (${parsed.entries.length} URL)`, { url: sm });
    for (const e of parsed.entries) {
      if (!opts.accept(e.loc, e) || seenUrls.has(e.loc)) continue;
      seenUrls.add(e.loc);
      yield e;
    }
  }
}

/** Sitemap URLs declared in robots.txt (falls back to /sitemap.xml). */
export async function sitemapsFromRobots(ctx: AdapterContext, fallback: string[] = ["/sitemap.xml"]): Promise<string[]> {
  const robots = await ctx.http.getRobots(new URL(ctx.baseUrl).origin);
  const declared = robots?.sitemaps ?? [];
  return declared.length ? declared : fallback.map((p) => new URL(p, ctx.baseUrl).toString());
}
