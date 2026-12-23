# ParaCompare — Tunisian parapharmacy price comparison

A price comparison platform for Tunisian online parapharmacies, plus a private competitor dashboard for VeraPara.

- **Public site (French, RTL-ready):** search (including by barcode), product comparison, price history, brands, categories, promotions, merchants, favourites and price alerts.
- **Private area (`/admin`):** VeraPara compared with the market, **wholesale purchase prices (Santé Access) with margins**, suggested prices, products missing from VeraPara, match review, duplicates, synchronisation control, settings.
- **Scraping engine and worker:** run from the same repository. Jobs are stored in PostgreSQL and never run inside an HTTP request.

Stack: Next.js 16 (App Router, Cache Components), TypeScript, Neon PostgreSQL, Drizzle ORM, Tailwind CSS 4, shadcn/ui, Lucide, Cheerio, undici, Zod, Recharts. `playwright-core` is optional. There is no separate backend, no Redis and no Express.

---

## 1. Installation

Requirements: Node.js ≥ 20.9 (tested with Node 24) and a PostgreSQL 15+ database (Neon recommended).

```bash
npm install
cp .env.example .env.local      # then fill in the values (see §2)
npm run db:migrate              # creates the tables + seeds merchants and default settings
npm run admin:create -- --email=you@verapara.tn --password='a-long-password' --role=admin
npm run dev                     # http://localhost:3000
```

### Local database without Neon

To develop without a Neon account, the repository includes an embedded PostgreSQL (PGlite, with the real `pg_trgm` extension):

```bash
npm run db:local -- --dir=.pglite --port=5433      # keep this terminal open
# .env.local:
#   DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5433/postgres
#   DATABASE_SSL=disable
```

`.pglite/` is gitignored. Use it for development only.

## 2. Environment variables

All variables are **server-side only**. None is prefixed `NEXT_PUBLIC_` except the site name, and no credential ever reaches the browser. See [.env.example](.env.example).

| Variable | Required | Purpose |
|---|---|---|
| `DATABASE_URL` | **yes** | Neon *pooled* connection string. TLS with certificate verification is enforced (`DATABASE_SSL=require`). |
| `DATABASE_POOL_MAX` | no (10) | Pool size per process (web app and worker each have their own pool). |
| `AUTH_SECRET` | **yes** | ≥ 32 characters. Signs session cookies (HS256). |
| `CRON_SECRET` | yes for the scheduler | ≥ 24 characters. Bearer token for `/api/cron/sync`. |
| `SITE_URL` | yes in production | Canonical URLs, sitemap, JSON-LD. |
| `NEXT_PUBLIC_SITE_NAME` | no | Public brand name (default "ParaCompare"). |
| `SCRAPER_USER_AGENT`, `SCRAPER_CONTACT_URL` | no | Identify the crawler honestly. A contact URL is recommended. |
| `SCRAPER_TIMEOUT_MS`, `SCRAPER_MAX_RETRIES` | no | Per-request timeout and retry budget (exponential backoff with jitter). |
| `SCRAPER_ENABLE_BROWSER`, `SCRAPER_BROWSER_PATH` | no | Optional headless Chromium for JavaScript-only stores (none of the current 8 needs it). |
| `VERAPARA_API_URL`, `VERAPARA_API_KEY` | **recommended** | VeraPara's authorised catalogue API (see §6). |
| `SANTEACCESS_LOGIN`, `SANTEACCESS_PASSWORD` | for supplier prices | VeraPara's own customer account on the Santé Access B2B portal (see §9b). Worker only. |

Generate secrets with:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

## 3. Neon setup

1. Create a Neon project, preferably in the region closest to your hosting.
2. Copy the **pooled** connection string (host contains `-pooler`) into `DATABASE_URL`.
3. Run `npm run db:migrate`. It:
   - checks what already exists, and **refuses to run** (exit code 2) if tables with this project's names exist without Drizzle's migration journal, so existing data is never overwritten;
   - leaves unrelated tables untouched;
   - applies the SQL migrations in [drizzle/](drizzle/) (`pg_trgm` extension, 16 tables, constraints and indexes). No migration drops a table or a column;
   - seeds the 8 merchants (static fields only) and default settings, without overwriting values already edited in the admin.

Schema changes: edit [lib/db/schema.ts](lib/db/schema.ts), run `npm run db:generate`, review the generated SQL, then run `npm run db:migrate`.

## 4. npm commands

| Command | What it does |
|---|---|
| `npm run dev` / `build` / `start` | Next.js development, production build, production server. The build does **not** need database access. |
| `npm run lint` / `typecheck` / `test` | ESLint, `tsc --noEmit`, Vitest (money parsing, normalisation, matching rules, pricing rules, robots, sitemaps, structured data, SSRF guard). |
| `npm run db:migrate` | Safe migrations and seed (see §3). |
| `npm run db:local` | Embedded local PostgreSQL (see §1). |
| `npm run scrape:all` | Full sync of every active merchant, sequentially. |
| `npm run scrape:merchant -- --merchant=paraland` | Full sync of one merchant. |
| `npm run scrape:prices [-- --merchant=…]` | Price and stock refresh only. |
| `npm run scrape:probe -- --merchant=… --limit=5` | Dry run that needs no database: prints what the adapter extracts. |
| `npm run match:products [-- --rematch] [--merchant=…]` | Product matching (only unmatched offers, or all of them with `--rematch`; manual decisions are never changed). |
| `npm run supplier:sync [-- --supplier=santeaccess] [--skip-matching]` | Download the wholesale catalogue(s), record price changes, match items to products. |
| `npm run supplier:match [-- --rematch]` | Re-run supplier matching only (manual decisions are never changed). |
| `npm run duplicates:own [-- --dry-run]` | Find VeraPara products listed twice (VeraPara title on one product, competitors on another). Certain pairs are merged, the rest are proposed on /admin/tarifs (« Doublon à vérifier »). Also runs after each full sync. |
| `npm run suppliers:verapara [-- --dry-run --verbose]` | Find the Santé Access article of each VeraPara product without a purchase price (abbreviations, box counts, strict size / number / variant / price checks). Sure links are made, the rest are proposed on /admin/tarifs (« Article à lier »). Also runs after each supplier sync and each full sync. |
| `npm run duplicates:merge [-- --dry-run] [-- --stats]` | Merge the certain duplicates of Tarifs « Doublon à vérifier » and /admin/doublons: every listing of both products must agree (same words or barcode, same numbers, no variant word, prices within 25 %; devices only on barcode or identical words). Also the « Fusionner les certains » button on /admin/doublons. |
| `npm run verapara:close-out [-- --dry-run]` | Empty the review lists for products sold on verapara.tn: each pending correspondence / « Doublon à vérifier » is validated (same barcode, same words, same name + 1–2 words or ≥ 80 % similar, no size/SPF/number/variant difference, prices within 40 %) or refused. Correspondances and Doublons pages show VeraPara products by default (« Tout le catalogue » for the rest). |
| `npm run matches:auto [-- --dry-run] [-- --stats]` | Validate the obvious proposals of /admin/correspondances (same words or 1–2 extra words, same size, no variant word, price within 20–30 %) and refuse plain items with clearly different sizes. Also runs after each sync and from the « Valider les évidentes » button. |
| `npm run supplier:probe [-- --limit=20]` | Dry run without a database: logs in and prints the parsed catalogue. |
| `npm run worker [-- --once] [--no-schedule] [--verbose]` | Persistent worker: schedules due jobs every minute and runs queued jobs. |
| `npm run admin:create -- --email=… --password=… --role=admin\|analyst` | Create a staff account, or update one (this revokes its sessions). |

Common scraper options:

- `--limit=N`: process only N products.
- `--url=https://…,https://…`: process only these product URLs.
- `--filter=regex`: keep only URLs that match.
- `--retry-failed`: retry the pages that failed last time.
- `--skip-matching`: skip product matching for this run.
- `--verbose`: print debug output.

Runs using `--limit`, `--url` or `--filter` are *partial*. They never mark products as missing, and they don't count as a catalogue sync for the scheduler.

## 5. Production deployment

The web app and the worker are two processes from the same repository, sharing the database.

1. **Web app:** deploy with `npm run build && npm start` (or on Vercel).
2. **Worker:** run `npm run worker` on any host that stays up (a VM, Fly.io, Railway, a container, systemd…). It is the only process that scrapes. Jobs survive restarts:
   - each job keeps its URL queue in `scraping_job_items`;
   - a job whose heartbeat is older than 3 minutes is resumed from where it stopped;
   - `FOR UPDATE SKIP LOCKED` lets several workers run safely, with at most one job per merchant at a time.
3. **Scheduler:** the worker schedules due jobs on its own. You can also, or instead, call the secured endpoint from an external cron (for example Vercel Cron or GitHub Actions):

   ```bash
   curl -X POST -H "Authorization: Bearer $CRON_SECRET" https://your-site/api/cron/sync
   ```

   The endpoint only **enqueues** due jobs and purges expired rate-limit windows, then returns immediately. If no worker is running, queued jobs wait, and the admin page shows a warning.

Frequencies are set per merchant in `/admin/scraping`. Defaults: a full sync every 24 h and a price refresh every 6 h. Setting a frequency to 0 disables it, and the scheduler as a whole can be switched off in `/admin/parametres`.

## 6. Merchant integrations: status

All 8 sites returned HTTP 200 with readable robots.txt files. None served a CAPTCHA or an anti-bot challenge during analysis. All of them render product data server-side, so no headless browser is needed.

| Store | Platform | Source used | Catalogue size (at analysis) | Not available from this source |
|---|---|---|---|---|
| **verapara.tn** (own store) | Next.js | **Authorised API when `VERAPARA_API_URL`/`VERAPARA_API_KEY` are set**. Otherwise public product pages from `sitemap.xml` (JSON-LD + page payload) | ~1,378 | Without the API: **barcode, brand, SKU** (not published on public pages, and `/api` is disallowed for anonymous crawlers by robots.txt). Brand is inferred from the title. |
| pharma-shop.tn | PrestaShop | Sitemap + product page (data-product JSON, JSON-LD, microdata) | ~11,600 | EAN only in the URL slug, when present |
| maparatunisie.tn | WooCommerce + Rank Math | Product sitemaps + product page (JSON-LD, variations) | ~51 sitemaps | The public Store API lists only 2 products, so product pages are read instead. Shipping (4.500 DT) is published in the structured data. |
| parafendri.tn | PrestaShop | Sitemap (French; Arabic duplicates skipped) + product page | ~6,245 | — |
| parapharmacieplus.tn | Custom PHP | Sitemap + product page (JSON-LD; SKU = EAN) | ~6,061 | Brand and category (brand inferred from the title) |
| paraland.tn | PrestaShop | Sitemap + product page | ~3,311 | — (shipping 7.000 DT in the structured data) |
| parashop.tn | OpenCart | `index.php?route=extension/feed/google_sitemap` (the sitemap route listed in robots.txt returns 404) + product page | ~7,126 products | EAN taken from the `mpn` field |
| tunisiepara.com | WooCommerce | Public Store API `/wp-json/wc/store/v1/products` (paginated) | ~12,479 | **Barcode**: matched on brand, name and size instead |

**VeraPara API:** the adapter calls `GET {VERAPARA_API_URL}?page=N&limit=100` with `Authorization: Bearer {VERAPARA_API_KEY}`. It accepts either an array or an object with `data` / `products` / `items`, and paginates with `totalPages` / `meta.totalPages` / `pagination.pages` / `meta.last_page`. The field mapping is deliberately tolerant ([lib/scraper/adapters/verapara.ts](lib/scraper/adapters/verapara.ts)). **The API contract has not been verified because no credentials were available.** Test it with `npm run scrape:probe -- --merchant=verapara --limit=5` once the variables are set, and adjust `mapApiProduct` if needed.

**Adding a store:**

1. Add an entry to [lib/merchants/registry.ts](lib/merchants/registry.ts).
2. Reuse an adapter (`prestashop`, `woocommerce-pages`, `woocommerce-store-api`, `opencart`), or write one implementing `MerchantAdapter` ([lib/scraper/types.ts](lib/scraper/types.ts)) and register it in [lib/scraper/adapters/index.ts](lib/scraper/adapters/index.ts).
3. Run `npm run db:migrate` (seed), then `npm run scrape:probe -- --merchant=new-slug --limit=5`.

## 7. Responsible scraping

- **robots.txt (RFC 9309):** fetched and respected for every host, including `Crawl-delay`. A 5xx response on robots.txt is treated as "disallow everything".
- **Throttling:** per-host minimum delay (default 1.2–1.5 s, never below 500 ms) and a concurrency limit (1–4) per merchant.
- **Retries:** exponential backoff with jitter, honouring `Retry-After`.
- **Honest crawler:** identifies itself with its own user agent. CAPTCHAs, logins, paywalls and anti-bot protections are **never bypassed**. When one is detected, the merchant is marked *blocked*, the job stops, and the admin page reports it. The only login the application uses is VeraPara's own customer account at its supplier (§9b).
- **SSRF protection:**
  - only http(s) URLs on the merchant's allow-listed hosts, with no credentials and no IP literals;
  - DNS is resolved and checked against private ranges at connect time, which prevents DNS rebinding;
  - every redirect hop is re-validated;
  - response bodies are capped at 20 MB.
- **Optional headless browser:** may only contact the merchant's allow-listed hosts, and never downloads images, fonts or media.

## 8. Data model and matching

- **Money:** stored as integer **millimes** (1 TND = 1,000 millimes). Parsing handles `42,500 DT`, `42.500 TND`, `1 234,567`, etc.
- **Canonical products vs offers:** `products` (canonical) is separate from `merchant_offers` (one row per store listing). Each price or stock change is appended to `price_history`.
- **Unavailable vs stale:**
  - unavailable offers are kept and shown as out of stock;
  - offers missing from a complete catalogue discovery become `missing`, with a safety guard: nothing is marked missing if more than 40 % of the catalogue would disappear;
  - prices not re-verified within `offers.stale_after_hours` (72 h by default) are flagged "Prix à confirmer".
- **Matching order:**
  1. a valid global EAN/GTIN (checksum verified; internal and fake codes are rejected);
  2. manufacturer reference within the same brand;
  3. pg_trgm similarity within the brand, on a normalised core name (French, English and Arabic, accents, units, multipacks).
- **Matching thresholds:** a match is automatic at score ≥ 0.90. Between 0.72 and 0.90 the offer is kept as its own product and a proposal goes to the review queue (`/admin/correspondances`).
- **Never auto-merged:** different sizes, SPF values, quantities, packs or bundles, shades, barcodes or brands are hard conflicts and are never merged automatically. Manual decisions are locked.
- **Duplicates:** `/admin/doublons` lists likely duplicates (same brand, size, SPF, quantity and bundle flag, similar names, never sold together by one store). Merging moves offers, history, favourites and alerts, and the old URL redirects (308).

## 9. VeraPara dashboard

`/admin` (roles `analyst` and `admin`):

- VeraPara's price compared with the lowest **in-stock** competitor price, as a difference in TND and %;
- where VeraPara is cheapest, tied, or beaten;
- the most aggressive competitors;
- recent competitor price changes;
- products sold by competitors but not by VeraPara;
- CSV export (semicolon-separated, UTF-8 BOM for Excel, protected against formula injection).

**Suggested prices** go just under the cheapest competitor (`pricing.undercut_percent`, rounded down to `pricing.rounding_millimes`). A "possible margin" is flagged when VeraPara is more than `pricing.raise_gap_percent` below the market. These are suggestions only: **the application never writes a price to VeraPara.**

## 9b. Wholesale supplier prices (Santé Access)

`/admin/fournisseurs` compares what VeraPara **pays** with what it **sells** and what the market charges.

- **Source:** the B2B portal `b2b.santeaccess.tn`, read with VeraPara's own customer account (`SANTEACCESS_LOGIN` / `SANTEACCESS_PASSWORD`). One sync = login, **one** catalogue request (the portal's own search page with the wildcard `%`, ~10,800 articles, ~17 MB), logout. About 20 seconds. The cart and order endpoints are never called.
- **Data per article:** supplier code, designation, availability (available / limited / unavailable), pharmacist price HT, VAT, price TTC, and the **free-goods formula** ("Promotion 6+1" = buy 6, get 1 free).
- **Real unit cost:** `TTC × N / (N + M)` when an N+M promotion exists (6+1 at 10.000 → 8.571).
- **Matching:** supplier designations are abbreviated (`CR`, `NETT`, `P/S`, `COMP B/30`, names cut at 50 characters), so they are expanded first ([lib/suppliers/parse.ts](lib/suppliers/parse.ts)). Each article is then compared with the canonical product *and every store title* of products of the same brand, with the same hard conflicts as store matching (size, SPF, quantity, pack, shade, bundle). Supplier articles never create public products. Thresholds: `suppliers.auto_threshold` (0.86) and `suppliers.review_threshold` (0.66). Proposals are validated or refused in the page, and any article can be attached by hand (product id, slug or URL).
- **Views:** articles sold by VeraPara with their margin; **opportunities** (available from the supplier, sold by competitors, absent from VeraPara); **cost alerts** (VeraPara at or below cost, or a competitor below your purchase cost); N+M promotions; review queue; CSV export.
- **Suggested price:** just under the cheapest in-stock competitor (same rules as §9), but never below `cost / (1 − pricing.min_margin_percent)` (default 15 % of the selling price).
- **Privacy:** supplier data lives in its own tables (`suppliers`, `supplier_items`, `supplier_price_history`). No public query reads them, so purchase prices cannot reach the public site.
- **Scheduling:** the worker syncs each active supplier every `sync_frequency_minutes` (default 24 h), and right away when "Synchroniser maintenant" is clicked. A claim column prevents two workers from syncing the same supplier at once.
- **TLS note:** the portal's server does not send its intermediate certificate. The client completes the chain the way browsers do: it follows the certificate's AIA "CA Issuers" URL and checks every link. It never disables verification.

## 10. Security

- **Authentication:**
  - passwords hashed with scrypt, constant-time comparison;
  - signed HttpOnly cookie (`SameSite=Lax`, `Secure` in production);
  - sessions revocable per user (`session_version`).
- **Authorisation (RBAC: `user`, `analyst`, `admin`):**
  - `proxy.ts` performs an optimistic gate;
  - every admin page, server action and route handler re-checks the session and role against the database;
  - settings and merchant configuration are restricted to `admin`.
- **Input validation:** every input is validated with Zod. SQL always goes through Drizzle's parameterised queries.
- **Rate limits:** stored in PostgreSQL, so shared across instances. They cover login (per IP and per account), registration, search suggestions, user actions, admin actions and exports.
- **Cron endpoint:** checks its bearer token with a constant-time comparison.
- **Security headers:** `nosniff`, `X-Frame-Options: DENY`, Referrer-Policy, Permissions-Policy, HSTS and COOP.
- **Outbound links and images:**
  - outbound merchant links are validated against the merchant's hosts (`rel="nofollow noopener noreferrer sponsored"`);
  - product images are hot-linked with `referrerPolicy="no-referrer"` and never proxied, so the image optimiser can't be used as an SSRF relay.

## 11. Known limitations and missing pieces

- **Missing credentials:** `DATABASE_URL` (Neon), `AUTH_SECRET`, `CRON_SECRET`, and **`VERAPARA_API_URL` / `VERAPARA_API_KEY`**. Without the VeraPara API, VeraPara barcodes, SKUs and brands are unavailable, so VeraPara offers are matched on brand, name and size only.
- **Email alerts are not implemented** (no SMTP provider configured). Triggered price alerts appear on `/alertes` and as a badge in the header.
- **Shipping costs** are shown only when published in a product page's structured data (MaPara Tunisie, Paraland), or entered and verified by an administrator with a source. Otherwise the page says "Livraison non vérifiée" and shows no delivered total.
- **Sitemap:** the generated `sitemap.xml` holds up to 45,000 products. Split it with `generateSitemaps()` beyond that.
- **Redirects on streamed pages:** redirects for merged products, and 404s, happen inside a streamed (Suspense) section. They are sent as an RSC redirect plus a meta refresh, or as a `noindex` page, rather than a 3xx/404 status code.
- **Arabic:** the interface is in French, and the layout uses logical CSS properties ready for RTL. An Arabic dictionary exists in [lib/i18n](lib/i18n), but no Arabic routes are wired yet.
