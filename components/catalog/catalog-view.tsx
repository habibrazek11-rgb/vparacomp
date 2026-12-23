import { ChevronLeft, ChevronRight, SearchX } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { DatabaseUnavailable, EmptyState } from "@/components/common/states";
import { ProductGrid, ProductGridSkeleton } from "@/components/product/product-card";
import { formatNumber } from "@/lib/format";
import { parseFilters, type CatalogFilters } from "@/lib/queries/catalog";
import { cachedBrands, cachedCategories, cachedMerchants, cachedSearch } from "@/lib/queries/public";
import { load } from "@/lib/queries/safe";
import { CatalogFilters as FiltersPanel, SortSelect, type FacetOptions } from "./filters";

type SP = Promise<Record<string, string | string[] | undefined>>;
type Fixed = Partial<Pick<CatalogFilters, "brand" | "category" | "merchant" | "promo">>;

/**
 * Filterable, paginated product listing. `fixed` holds facets imposed by the
 * route (e.g. the brand on /marques/[slug]); they override the query string.
 */
export function CatalogView({ searchParams, fixed = {}, basePath }: { searchParams: SP; fixed?: Fixed; basePath: string }) {
  return (
    <div className="flex flex-col gap-4 lg:flex-row lg:gap-8">
      <Suspense fallback={<aside className="hidden w-60 shrink-0 lg:block" aria-hidden />}>
        <Facets fixed={fixed} />
      </Suspense>
      <div className="min-w-0 flex-1">
        <Suspense fallback={<ResultsSkeleton />}>
          <Results searchParams={searchParams} fixed={fixed} basePath={basePath} />
        </Suspense>
      </div>
    </div>
  );
}

async function Facets({ fixed }: { fixed: Fixed }) {
  const r = await load(() => Promise.all([cachedBrands(), cachedCategories(), cachedMerchants()]));
  if (!r.ok) return null;
  const [brands, categories, merchants] = r.data;
  const options: FacetOptions = {
    brands: brands.map((b) => ({ value: b.slug, label: b.name, count: b.product_count })),
    categories: categories.map((c) => ({ value: c.slug, label: c.name, count: c.product_count })),
    merchants: merchants.map((m) => ({ value: m.slug, label: m.name })),
  };
  const fixedKeys = (["brand", "category", "merchant"] as const).filter((k) => fixed[k]);
  return <FiltersPanel options={options} fixed={fixedKeys} />;
}

async function Results({ searchParams, fixed, basePath }: { searchParams: SP; fixed: Fixed; basePath: string }) {
  const sp = await searchParams;
  const filters: CatalogFilters = { ...parseFilters(sp), ...fixed };
  const r = await load(() => cachedSearch(filters));
  if (!r.ok) return <DatabaseUnavailable error={r.error === "unavailable" ? r.message : undefined} />;
  const { items, total, page, pageCount, fuzzy, barcodeMatch } = r.data;
  const hasQuery = Boolean(filters.q);

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground" aria-live="polite">
          <span className="font-semibold text-foreground tabular">{formatNumber(total)}</span> produit{total > 1 ? "s" : ""}
          {hasQuery ? (
            <>
              {" "}
              pour « <span className="text-foreground">{filters.q}</span> »
            </>
          ) : null}
          {barcodeMatch ? " (code-barres)" : null}
          {fuzzy ? " · résultats approchants" : null}
        </p>
        <div className="flex items-center gap-2">
          <SortSelect allowRelevance={hasQuery && !barcodeMatch} />
        </div>
      </div>
      {items.length ? (
        <>
          <ProductGrid items={items} priorityCount={4} withSidebar />
          <Pager page={page} pageCount={pageCount} sp={sp} basePath={basePath} />
        </>
      ) : (
        <EmptyState
          icon={SearchX}
          title="Aucun produit ne correspond"
          description={
            barcodeMatch
              ? "Ce code-barres n’est associé à aucun produit suivi. Les marchands ne publient pas toujours les codes-barres."
              : "Essayez d’élargir vos filtres ou de vérifier l’orthographe."
          }
          action={{ href: basePath, label: "Réinitialiser" }}
        />
      )}
    </>
  );
}

function Pager({ page, pageCount, sp, basePath }: { page: number; pageCount: number; sp: Record<string, string | string[] | undefined>; basePath: string }) {
  if (pageCount <= 1) return null;
  const href = (p: number) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(sp)) if (typeof v === "string" && v && k !== "page") q.set(k, v);
    if (p > 1) q.set("page", String(p));
    const s = q.toString();
    return s ? `${basePath}?${s}` : basePath;
  };
  const pages = new Set([1, pageCount, page - 1, page, page + 1].filter((p) => p >= 1 && p <= pageCount));
  const list = [...pages].sort((a, b) => a - b);
  return (
    <nav className="mt-8 flex items-center justify-center gap-1" aria-label="Pagination">
      <PageLink href={page > 1 ? href(page - 1) : null} label="Page précédente">
        <ChevronLeft className="size-4 rtl:rotate-180" />
      </PageLink>
      {list.map((p, i) => (
        <span key={p} className="flex items-center">
          {i > 0 && p - list[i - 1] > 1 ? <span className="px-1.5 text-muted-foreground">…</span> : null}
          <Link
            href={href(p)}
            aria-current={p === page ? "page" : undefined}
            className={`flex h-9 min-w-9 items-center justify-center rounded-lg px-2 text-sm tabular ${p === page ? "bg-primary font-semibold text-primary-foreground" : "hover:bg-accent"}`}
          >
            {p}
          </Link>
        </span>
      ))}
      <PageLink href={page < pageCount ? href(page + 1) : null} label="Page suivante">
        <ChevronRight className="size-4 rtl:rotate-180" />
      </PageLink>
    </nav>
  );
}

function PageLink({ href, label, children }: { href: string | null; label: string; children: React.ReactNode }) {
  if (!href)
    return (
      <span className="flex size-9 items-center justify-center rounded-lg text-muted-foreground/40" aria-hidden>
        {children}
      </span>
    );
  return (
    <Link href={href} aria-label={label} className="flex size-9 items-center justify-center rounded-lg hover:bg-accent">
      {children}
    </Link>
  );
}

function ResultsSkeleton() {
  return (
    <>
      <div className="mb-4 flex justify-between">
        <div className="h-5 w-32 animate-pulse rounded bg-muted" />
        <div className="h-9 w-48 animate-pulse rounded-lg bg-muted" />
      </div>
      <ProductGridSkeleton count={12} withSidebar />
    </>
  );
}
