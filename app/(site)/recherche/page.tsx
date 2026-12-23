import type { Metadata } from "next";
import { Suspense } from "react";
import { CatalogView } from "@/components/catalog/catalog-view";
import { SearchBox } from "@/components/site/search-box";

export const metadata: Metadata = { title: "Recherche", robots: { index: false, follow: true } };

export default function SearchPage({ searchParams }: PageProps<"/recherche">) {
  return (
    <div className="container-page py-8">
      <h1 className="text-2xl font-bold tracking-tight">Recherche</h1>
      <p className="mt-1 text-sm text-muted-foreground">Nom de produit, marque ou code-barres (EAN-13 / EAN-8 / UPC).</p>
      <Suspense fallback={<div className="mt-4 mb-6 h-11 max-w-xl animate-pulse rounded-xl bg-muted" />}>
        <SearchField searchParams={searchParams} />
      </Suspense>
      <CatalogView searchParams={searchParams} basePath="/recherche" />
    </div>
  );
}

async function SearchField({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.slice(0, 120) : "";
  return <SearchBox key={q} className="mt-4 mb-6 max-w-xl" defaultValue={q} autoFocus={!q} />;
}
