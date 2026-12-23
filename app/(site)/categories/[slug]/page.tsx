import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { CatalogView } from "@/components/catalog/catalog-view";
import { PageHeader } from "@/components/common/states";
import { cachedCategory } from "@/lib/queries/public";
import { load, safeQuery } from "@/lib/queries/safe";

export async function generateMetadata({ params }: PageProps<"/categories/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  const r = await safeQuery(() => cachedCategory(slug));
  const name = r.ok && r.data ? r.data.name : null;
  if (!name) return { title: "Catégorie", robots: { index: false } };
  return {
    title: `${name} : comparer les prix`,
    description: `Produits ${name.toLowerCase()} comparés chez les parapharmacies tunisiennes : prix le plus bas, promotions, disponibilité.`,
    alternates: { canonical: `/categories/${slug}` },
  };
}

export default function CategoryPage({ params, searchParams }: PageProps<"/categories/[slug]">) {
  return (
    <div className="container-page py-8">
      <Suspense fallback={<div className="mb-6 h-14 w-72 animate-pulse rounded-lg bg-muted" />}>
        <CategoryHeader params={params} />
      </Suspense>
      <Suspense>
        <CategoryCatalog params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function CategoryHeader({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const r = await load(() => cachedCategory(slug));
  if (r.ok && !r.data) notFound();
  const c = r.ok ? r.data : null;
  return <PageHeader title={c?.name ?? "Catégorie"} description={c ? `${c.product_count} produits comparés` : undefined} />;
}

async function CategoryCatalog({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { slug } = await params;
  return <CatalogView searchParams={searchParams} fixed={{ category: slug }} basePath={`/categories/${slug}`} />;
}
