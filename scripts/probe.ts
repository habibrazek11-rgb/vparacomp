/**
 * Dry-run probe of merchant adapters against the live websites. No database needed.
 *   npm run scrape:probe -- --merchant=paraland --limit=5 [--json]
 *   npm run scrape:probe -- --all --limit=3
 */
import "./_env";
import { MERCHANTS } from "../lib/merchants/registry";
import { getAdapter } from "../lib/scraper/adapters";
import { HttpClient } from "../lib/scraper/http";
import type { AdapterContext, DiscoveredItem } from "../lib/scraper/types";
import { formatTnd } from "../lib/money";
import { extractSize, extractSpf, isPromoBundle } from "../lib/text/normalize";
import { parseArgs } from "./_env";

async function probe(slug: string, limit: number, json: boolean, skip: number) {
  const m = MERCHANTS.find((x) => x.slug === slug);
  if (!m) throw new Error(`Marchand inconnu : ${slug}`);
  const adapter = getAdapter(m.adapterKey);
  const controller = new AbortController();
  const http = new HttpClient({ allowedHosts: m.allowedHosts, requestDelayMs: m.requestDelayMs, maxConcurrency: 1, signal: controller.signal });
  const ctx: AdapterContext = {
    http,
    baseUrl: m.baseUrl,
    signal: controller.signal,
    limit: limit + skip,
    log: (level, message, c) => {
      if (level !== "debug") console.log(`  [${level}] ${message}${c?.url ? ` (${c.url})` : ""}`);
    },
  };
  console.log(`\n=== ${m.name} — ${adapter.source}`);
  const t0 = Date.now();
  const items: DiscoveredItem[] = [];
  for await (const it of adapter.discover(ctx)) items.push(it);
  console.log(`  ${items.length} URL découvertes en ${Date.now() - t0} ms`);
  let ok = 0;
  for (const it of items.slice(skip)) {
    try {
      const r = await adapter.extract(ctx, it);
      if (r.kind !== "offer") {
        console.log(`  - ${r.kind}: ${r.reason} ${it.url}`);
        continue;
      }
      ok++;
      const o = r.offer;
      if (json) console.log(JSON.stringify({ ...o, description: o.description?.slice(0, 80) }, null, 2));
      else
        console.log(
          `  ✓ ${o.title.slice(0, 70)}\n     prix ${formatTnd(o.priceMillimes)}${o.originalPriceMillimes ? ` (barré ${formatTnd(o.originalPriceMillimes)})` : ""} · ${o.availability}` +
            ` · marque ${o.brand ?? "—"} · EAN ${o.gtin ?? "—"} · sku ${o.sku ?? "—"} · cat ${o.category ?? "—"}` +
            ` · taille ${JSON.stringify(extractSize(o.title))} · spf ${extractSpf(o.title) ?? "—"} · lot ${isPromoBundle(o.title)}` +
            ` · img ${o.imageUrl ? "oui" : "non"} · variantes ${o.variants?.length ?? 0}${o.shippingFeeMillimes ? ` · livraison ${formatTnd(o.shippingFeeMillimes)}` : ""}`,
        );
    } catch (err) {
      console.log(`  ✗ ${(err as Error).name}: ${(err as Error).message} ${it.url}`);
    }
  }
  console.log(`  → ${ok}/${items.length - skip} extraits, ${http.requestCount} requêtes, ${Date.now() - t0} ms`);
}

async function main() {
  const { args } = parseArgs();
  const limit = Number(args.limit ?? 3);
  const skip = Number(args.skip ?? 0);
  const slugs = args.all ? MERCHANTS.map((m) => m.slug) : [String(args.merchant ?? "")];
  for (const s of slugs) {
    try {
      await probe(s, limit, Boolean(args.json), skip);
    } catch (err) {
      console.log(`  ✗ ${s}: ${(err as Error).message}`);
    }
  }
}

main();
