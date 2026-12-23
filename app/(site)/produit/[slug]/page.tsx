import { Barcode, ChevronRight, Info, PiggyBank } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, permanentRedirect } from "next/navigation";
import { Suspense } from "react";
import { DatabaseUnavailable } from "@/components/common/states";
import { ProductGrid } from "@/components/product/product-card";
import { ProductImage } from "@/components/product/product-image";
import { OfferTable, offerState, pickBest } from "@/components/product/offer-table";
import { PriceHistoryChart, type HistorySeries } from "@/components/product/price-history-chart";
import { ProductUserActions } from "@/components/product/user-actions";
import { getCurrentUser } from "@/lib/auth/session";
import { formatSize, relativeTime } from "@/lib/format";
import { merchantColor } from "@/lib/merchant-colors";
import { formatTnd } from "@/lib/money";
import type { OfferRow } from "@/lib/queries/catalog";
import { cachedPriceHistory, cachedProduct, cachedSimilar, cachedStaleAfterHours } from "@/lib/queries/public";
import { requestTime } from "@/lib/request-time";
import { load, safeQuery } from "@/lib/queries/safe";
import { getProductUserState } from "@/lib/queries/user";
import { absoluteUrl, SITE } from "@/lib/site";

type Params = Promise<{ slug: string }>;

export async function generateMetadata({ params }: PageProps<"/produit/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  const r = await safeQuery(() => cachedProduct(slug));
  if (!r.ok || !r.data || "redirectTo" in r.data) return { title: "Produit", robots: { index: false } };
  const { product: p, offers } = r.data;
  const available = offers.filter((o) => offerState(o) === "available").length;
  const price = p.min_price_millimes ? ` dès ${formatTnd(p.min_price_millimes)}` : "";
  return {
    title: `${p.name}${price}`,
    description: `Comparez le prix de ${p.name}${p.brand_name ? ` (${p.brand_name})` : ""} chez ${offers.length} parapharmacie${offers.length > 1 ? "s" : ""} en Tunisie${price}. ${available} offre${available > 1 ? "s" : ""} en stock, historique des prix.`,
    alternates: { canonical: `/produit/${p.slug}` },
    openGraph: { title: p.name, images: p.image_url ? [{ url: p.image_url }] : undefined, type: "website" },
    robots: p.offer_count ? undefined : { index: false },
  };
}

export default function ProductPage({ params }: PageProps<"/produit/[slug]">) {
  return (
    <div className="container-page py-6">
      <Suspense fallback={<ProductSkeleton />}>
        <ProductContent params={params} />
      </Suspense>
    </div>
  );
}

async function ProductContent({ params }: { params: Params }) {
  const { slug } = await params;
  const r = await load(() => Promise.all([cachedProduct(slug), cachedStaleAfterHours()]));
  if (!r.ok) return <DatabaseUnavailable error={r.error === "unavailable" ? r.message : undefined} />;
  const [data, staleAfterHours] = r.data;
  if (!data) notFound();
  if ("redirectTo" in data) {
    if (data.redirectTo) permanentRedirect(`/produit/${data.redirectTo}`);
    notFound();
  }
  const { product: p, offers } = data;
  const now = requestTime();
  const best = pickBest(offers, staleAfterHours, now);
  const available = offers.filter((o) => offerState(o) === "available" && o.price_millimes !== null);
  const prices = available.map((o) => o.price_millimes!);
  const maxAvail = prices.length ? Math.max(...prices) : null;
  const saving = best?.price_millimes && maxAvail && available.length > 1 ? maxAvail - best.price_millimes : 0;
  const size = formatSize(p.size_value, p.size_unit);

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: p.name,
    image: p.image_url ?? undefined,
    brand: p.brand_name ? { "@type": "Brand", name: p.brand_name } : undefined,
    gtin13: p.gtin && p.gtin.length === 13 ? p.gtin : undefined,
    gtin: p.gtin && p.gtin.length !== 13 ? p.gtin : undefined,
    category: p.category_name ?? undefined,
    url: absoluteUrl(`/produit/${p.slug}`),
    offers: prices.length
      ? {
          "@type": "AggregateOffer",
          priceCurrency: "TND",
          lowPrice: (Math.min(...prices) / 1000).toFixed(3),
          highPrice: (Math.max(...prices) / 1000).toFixed(3),
          offerCount: available.length,
          availability: "https://schema.org/InStock",
        }
      : undefined,
  };

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }} />
      <nav aria-label="Fil d’Ariane" className="mb-4 flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
        <Link href="/" className="hover:text-foreground">
          Accueil
        </Link>
        <ChevronRight className="size-3 rtl:rotate-180" aria-hidden />
        {p.category_slug ? (
          <>
            <Link href={`/categories/${p.category_slug}`} className="hover:text-foreground">
              {p.category_name}
            </Link>
            <ChevronRight className="size-3 rtl:rotate-180" aria-hidden />
          </>
        ) : null}
        {p.brand_slug ? (
          <Link href={`/marques/${p.brand_slug}`} className="hover:text-foreground">
            {p.brand_name}
          </Link>
        ) : null}
      </nav>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-10">
        <div className="lg:sticky lg:top-20 lg:self-start">
          <ProductImage src={p.image_url} alt={p.name} priority className="aspect-square rounded-2xl border" />
        </div>

        <div className="min-w-0">
          {p.brand_slug ? (
            <Link href={`/marques/${p.brand_slug}`} className="text-xs font-semibold uppercase tracking-wide text-primary hover:underline">
              {p.brand_name}
            </Link>
          ) : null}
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-balance sm:text-[1.7rem] sm:leading-tight">{p.name}</h1>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
            {size ? <span>Contenance : {size}</span> : null}
            {p.spf ? <span>SPF {p.spf}</span> : null}
            {p.unit_count && p.unit_count > 1 ? <span>{p.unit_count} unités</span> : null}
            {p.is_bundle ? <span>Coffret / lot</span> : null}
            {p.gtin ? (
              <span className="inline-flex items-center gap-1 tabular">
                <Barcode className="size-3.5" aria-hidden /> {p.gtin}
              </span>
            ) : null}
          </div>

          <div className="mt-5 rounded-2xl border bg-card p-5">
            {best?.price_millimes ? (
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div>
                  <p className="text-sm text-muted-foreground">Meilleur prix</p>
                  <p className="text-3xl font-bold text-primary tabular">{formatTnd(best.price_millimes)}</p>
                  <p className="mt-0.5 text-sm">
                    chez <span className="font-semibold">{best.merchant_name}</span>
                    <span className="text-muted-foreground"> · vérifié {relativeTime(best.last_checked_at, now)}</span>
                  </p>
                </div>
                {saving > 0 ? (
                  <div className="flex items-center gap-2.5 rounded-xl bg-accent px-3.5 py-2.5">
                    <PiggyBank className="size-5 text-primary" aria-hidden />
                    <div className="text-sm">
                      <p className="font-semibold tabular">Économisez jusqu’à {formatTnd(saving)}</p>
                      <p className="text-xs text-muted-foreground tabular">soit {Math.round((saving / maxAvail!) * 100)} % par rapport à l’offre la plus chère</p>
                    </div>
                  </div>
                ) : null}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">Aucune offre en stock actuellement. Créez une alerte pour être prévenu.</p>
            )}
            <div className="mt-4">
              <Suspense fallback={<div className="h-10 w-80 animate-pulse rounded-lg bg-muted" />}>
                <UserActions productId={p.id} minPrice={best?.price_millimes ?? null} />
              </Suspense>
            </div>
          </div>

          <section aria-labelledby="h-offers" className="mt-8">
            <div className="mb-3 flex items-baseline justify-between gap-2">
              <h2 id="h-offers" className="text-lg font-bold tracking-tight">
                Comparer les {offers.length} offre{offers.length > 1 ? "s" : ""}
              </h2>
              <span className="text-xs text-muted-foreground">Du moins cher au plus cher</span>
            </div>
            {offers.length ? (
              <OfferTable offers={offers} staleAfterHours={staleAfterHours} now={now} />
            ) : (
              <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">Ce produit n’est plus proposé par les marchands suivis.</p>
            )}
            <p className="mt-2 flex items-start gap-1.5 text-xs text-muted-foreground">
              <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              Prix TTC relevés sur les sites des marchands. « Prix à confirmer » : non vérifié depuis plus de {staleAfterHours} h. Le prix affiché par le marchand fait foi.
            </p>
          </section>

          <section aria-labelledby="h-history" className="mt-8">
            <h2 id="h-history" className="mb-3 text-lg font-bold tracking-tight">
              Historique des prix
            </h2>
            <div className="rounded-2xl border bg-card p-4 sm:p-5">
              <Suspense fallback={<div className="h-72 animate-pulse rounded-lg bg-muted" />}>
                <History productId={p.id} offers={offers} />
              </Suspense>
            </div>
          </section>

          {p.description ? (
            <section aria-labelledby="h-desc" className="mt-8">
              <h2 id="h-desc" className="mb-2 text-lg font-bold tracking-tight">
                Description
              </h2>
              <p className="line-clamp-[12] whitespace-pre-line text-sm leading-6 text-muted-foreground">{p.description}</p>
              <p className="mt-1 text-[11px] text-muted-foreground">Description fournie par un marchand.</p>
            </section>
          ) : null}
        </div>
      </div>

      <Suspense>
        <Similar productId={p.id} brandSlug={p.brand_slug} />
      </Suspense>
    </>
  );
}

async function UserActions({ productId, minPrice }: { productId: number; minPrice: number | null }) {
  const user = await getCurrentUser().catch(() => null);
  const state = user ? await getProductUserState(user.id, productId).catch(() => ({ favorite: false, alert: null })) : { favorite: false, alert: null };
  return <ProductUserActions productId={productId} loggedIn={Boolean(user)} initialFavorite={state.favorite} initialAlert={state.alert} minPrice={minPrice} />;
}

async function History({ productId, offers }: { productId: number; offers: OfferRow[] }) {
  const r = await load(() => cachedPriceHistory(productId, 180));
  if (!r.ok) return <p className="text-sm text-muted-foreground">Historique indisponible.</p>;
  const seen = new Map<string, HistorySeries>();
  for (const o of offers) if (!seen.has(o.merchant_slug)) seen.set(o.merchant_slug, { slug: o.merchant_slug, name: o.merchant_name, color: merchantColor(o.merchant_slug) });
  for (const h of r.data) if (!seen.has(h.merchant_slug)) seen.set(h.merchant_slug, { slug: h.merchant_slug, name: h.merchant, color: merchantColor(h.merchant_slug) });
  const series = [...seen.values()].filter((s) => r.data.some((h) => h.merchant_slug === s.slug));
  return <PriceHistoryChart points={r.data} series={series} today={new Date().toISOString().slice(0, 10)} />;
}

async function Similar({ productId, brandSlug }: { productId: number; brandSlug: string | null }) {
  const r = await load(() => cachedSimilar(productId, brandSlug));
  if (!r.ok || !r.data.length) return null;
  return (
    <section aria-labelledby="h-similar" className="mt-14">
      <h2 id="h-similar" className="mb-4 text-lg font-bold tracking-tight">
        {brandSlug ? "Dans la même gamme" : "Produits similaires"}
      </h2>
      <ProductGrid items={r.data.slice(0, 5)} />
    </section>
  );
}

function ProductSkeleton() {
  return (
    <div className="grid gap-6 lg:grid-cols-[5fr_7fr] lg:gap-10" aria-busy="true" aria-label={`Chargement — ${SITE.name}`}>
      <div className="aspect-square animate-pulse rounded-2xl bg-muted" />
      <div className="space-y-4">
        <div className="h-4 w-24 animate-pulse rounded bg-muted" />
        <div className="h-8 w-full animate-pulse rounded bg-muted" />
        <div className="h-32 animate-pulse rounded-2xl bg-muted" />
        <div className="h-64 animate-pulse rounded-xl bg-muted" />
      </div>
    </div>
  );
}
