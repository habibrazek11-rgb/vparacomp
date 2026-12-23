import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { DatabaseUnavailable, EmptyState, PageHeader } from "@/components/common/states";
import { cachedBrands } from "@/lib/queries/public";
import { load } from "@/lib/queries/safe";

export const metadata: Metadata = {
  title: "Marques",
  description: "Toutes les marques de parapharmacie comparées : La Roche-Posay, Avène, Bioderma, Vichy, Uriage, SVR…",
  alternates: { canonical: "/marques" },
};

export default function BrandsPage() {
  return (
    <div className="container-page py-8">
      <PageHeader title="Marques" description="Choisissez une marque pour comparer les prix de toute sa gamme." />
      <Suspense fallback={<div className="h-96 animate-pulse rounded-xl bg-muted" />}>
        <BrandIndex />
      </Suspense>
    </div>
  );
}

async function BrandIndex() {
  const r = await load(() => cachedBrands());
  if (!r.ok) return <DatabaseUnavailable error={r.error === "unavailable" ? r.message : undefined} />;
  if (!r.data.length) return <EmptyState title="Aucune marque" description="Les marques apparaîtront après la première synchronisation." />;
  const groups = new Map<string, typeof r.data>();
  for (const b of r.data) {
    const letter = /^[a-z]/i.test(b.name) ? b.name[0].toUpperCase() : "#";
    groups.set(letter, [...(groups.get(letter) ?? []), b]);
  }
  const letters = [...groups.keys()].sort();
  return (
    <>
      <nav aria-label="Index alphabétique" className="mb-6 flex flex-wrap gap-1">
        {letters.map((l) => (
          <a key={l} href={`#lettre-${l}`} className="flex size-8 items-center justify-center rounded-md border bg-card text-sm font-medium hover:border-primary/40 hover:text-primary">
            {l}
          </a>
        ))}
      </nav>
      <div className="space-y-8">
        {letters.map((l) => (
          <section key={l} id={`lettre-${l}`} aria-label={`Marques — ${l}`} className="scroll-mt-24">
            <h2 className="mb-3 text-lg font-bold text-primary">{l}</h2>
            <ul className="grid grid-cols-2 gap-x-6 gap-y-1.5 sm:grid-cols-3 lg:grid-cols-4">
              {groups.get(l)!.map((b) => (
                <li key={b.slug}>
                  <Link href={`/marques/${b.slug}`} className="flex items-baseline justify-between gap-2 rounded-md px-2 py-1 text-sm hover:bg-accent">
                    <span className="truncate">{b.name}</span>
                    <span className="text-xs text-muted-foreground tabular">{b.product_count}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </>
  );
}
