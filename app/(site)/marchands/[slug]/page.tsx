import { ExternalLink, Truck } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { CatalogView } from "@/components/catalog/catalog-view";
import { formatNumber, relativeTime } from "@/lib/format";
import { formatTnd } from "@/lib/money";
import { cachedMerchant } from "@/lib/queries/public";
import { load, safeQuery } from "@/lib/queries/safe";

export async function generateMetadata({ params }: PageProps<"/marchands/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  const r = await safeQuery(() => cachedMerchant(slug));
  const name = r.ok && r.data ? r.data.name : null;
  if (!name) return { title: "Parapharmacie", robots: { index: false } };
  return {
    title: `Prix ${name}`,
    description: `Les produits et prix de ${name} comparés aux autres parapharmacies tunisiennes.`,
    alternates: { canonical: `/marchands/${slug}` },
  };
}

export default function MerchantPage({ params, searchParams }: PageProps<"/marchands/[slug]">) {
  return (
    <div className="container-page py-8">
      <Suspense fallback={<div className="mb-6 h-24 animate-pulse rounded-xl bg-muted" />}>
        <MerchantHeader params={params} />
      </Suspense>
      <Suspense>
        <MerchantCatalog params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function MerchantHeader({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const r = await load(() => cachedMerchant(slug));
  if (r.ok && !r.data) notFound();
  if (!r.ok || !r.data) return null;
  const m = r.data;
  return (
    <div className="mb-6 flex flex-col gap-4 rounded-xl border bg-card p-5 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{m.name}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {formatNumber(m.offers)} offres · {formatNumber(m.in_stock)} en stock · le moins cher sur {formatNumber(m.cheapest_count)} produits comparés · prix vérifiés{" "}
          {relativeTime(m.last_checked)}
        </p>
        <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
          <Truck className="size-3.5" aria-hidden />
          {m.shipping_fee_millimes !== null && m.shipping_verified_at ? `Livraison ${formatTnd(m.shipping_fee_millimes)}` : "Frais de livraison non vérifiés"}
        </p>
      </div>
      <a
        href={m.base_url}
        target="_blank"
        rel="nofollow noopener noreferrer"
        className="inline-flex items-center gap-1.5 self-start rounded-lg border px-3 py-2 text-sm font-medium hover:bg-accent sm:self-auto"
      >
        Visiter le site <ExternalLink className="size-3.5" aria-hidden />
      </a>
    </div>
  );
}

async function MerchantCatalog({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { slug } = await params;
  return <CatalogView searchParams={searchParams} fixed={{ merchant: slug }} basePath={`/marchands/${slug}`} />;
}
