import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { CatalogView } from "@/components/catalog/catalog-view";
import { PageHeader } from "@/components/common/states";
import { cachedBrand } from "@/lib/queries/public";
import { load, safeQuery } from "@/lib/queries/safe";

export async function generateMetadata({ params }: PageProps<"/marques/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  const r = await safeQuery(() => cachedBrand(slug));
  const name = r.ok && r.data ? r.data.name : null;
  if (!name) return { title: "Marque", robots: { index: false } };
  return {
    title: `${name} : comparer les prix en Tunisie`,
    description: `Tous les produits ${name} comparés chez les parapharmacies tunisiennes : prix le plus bas, promotions et historique.`,
    alternates: { canonical: `/marques/${slug}` },
  };
}

export default function BrandPage({ params, searchParams }: PageProps<"/marques/[slug]">) {
  return (
    <div className="container-page py-8">
      <Suspense fallback={<div className="mb-6 h-14 w-72 animate-pulse rounded-lg bg-muted" />}>
        <BrandHeader params={params} />
      </Suspense>
      <Suspense>
        <BrandCatalog params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function BrandHeader({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const r = await load(() => cachedBrand(slug));
  if (r.ok && !r.data) notFound();
  const brand = r.ok ? r.data : null;
  return (
    <PageHeader
      title={brand?.name ?? "Marque"}
      description={brand ? `${brand.product_count} produit${brand.product_count > 1 ? "s" : ""} comparé${brand.product_count > 1 ? "s" : ""}` : undefined}
    />
  );
}

async function BrandCatalog({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { slug } = await params;
  return <CatalogView searchParams={searchParams} fixed={{ brand: slug }} basePath={`/marques/${slug}`} />;
}
