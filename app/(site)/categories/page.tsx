import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { CategoryIcon } from "@/components/common/category-icon";
import { DatabaseUnavailable, EmptyState, PageHeader } from "@/components/common/states";
import { formatNumber } from "@/lib/format";
import { formatTnd } from "@/lib/money";
import { cachedCategories } from "@/lib/queries/public";
import { load } from "@/lib/queries/safe";

export const metadata: Metadata = {
  title: "Catégories",
  description: "Soins du visage, solaires, bébé et maman, compléments alimentaires, cheveux… Comparez les prix par catégorie.",
  alternates: { canonical: "/categories" },
};

export default function CategoriesPage() {
  return (
    <div className="container-page py-8">
      <PageHeader title="Catégories" />
      <Suspense fallback={<div className="h-96 animate-pulse rounded-xl bg-muted" />}>
        <CategoryGrid />
      </Suspense>
    </div>
  );
}

async function CategoryGrid() {
  const r = await load(() => cachedCategories());
  if (!r.ok) return <DatabaseUnavailable error={r.error === "unavailable" ? r.message : undefined} />;
  if (!r.data.length) return <EmptyState title="Aucune catégorie" description="Les catégories apparaîtront après la première synchronisation." />;
  return (
    <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {r.data.map((c) => (
        <li key={c.slug}>
          <Link href={`/categories/${c.slug}`} className="flex items-center gap-4 rounded-xl border bg-card p-4 transition-colors hover:border-primary/40 hover:bg-accent/30">
            <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-accent text-accent-foreground">
              <CategoryIcon slug={c.slug} className="size-5" />
            </span>
            <span className="min-w-0">
              <span className="block font-semibold">{c.name}</span>
              <span className="text-sm text-muted-foreground tabular">
                {formatNumber(c.product_count)} produits{c.min_price ? ` · dès ${formatTnd(c.min_price)}` : ""}
              </span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
