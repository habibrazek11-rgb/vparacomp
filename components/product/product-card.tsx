import Link from "next/link";
import { formatTnd } from "@/lib/money";
import { formatSize } from "@/lib/format";
import type { ProductCardData } from "@/lib/queries/catalog";
import { ProductImage } from "./product-image";

export function ProductCard({ p, priority }: { p: ProductCardData; priority?: boolean }) {
  const size = formatSize(p.size_value, p.size_unit);
  const spread = p.max_price_millimes && p.min_price_millimes && p.offer_count > 1 ? p.max_price_millimes - p.min_price_millimes : 0;
  const inStock = p.in_stock_offer_count > 0;
  return (
    <Link
      href={`/produit/${p.slug}`}
      className="group flex flex-col overflow-hidden rounded-xl border bg-card transition-all hover:-translate-y-0.5 hover:border-primary/30 hover:shadow-[0_8px_30px_-12px_rgba(16,80,60,0.25)] focus-visible:ring-2 focus-visible:ring-ring"
    >
      <div className="relative">
        <ProductImage src={p.image_url} alt={p.name} className="aspect-square border-b" priority={priority} />
        {p.max_discount_percent && inStock ? (
          <span className="absolute start-2 top-2 rounded-md bg-primary px-1.5 py-0.5 text-[11px] font-semibold text-primary-foreground tabular">
            −{Math.round(p.max_discount_percent)} %
          </span>
        ) : null}
      </div>
      <div className="flex flex-1 flex-col gap-1.5 p-3">
        {p.brand_name ? <span className="truncate text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{p.brand_name}</span> : null}
        <h3 className="line-clamp-2 min-h-[2.5rem] text-sm leading-5 font-medium text-foreground">{p.name}</h3>
        {size ? <span className="text-xs text-muted-foreground">{size}</span> : null}
        <div className="mt-auto pt-2">
          {p.min_price_millimes ? (
            <>
              <div className="flex items-baseline gap-1.5">
                {p.offer_count > 1 ? <span className="text-[11px] text-muted-foreground">dès</span> : null}
                <span className="text-lg font-bold text-foreground tabular">{formatTnd(p.min_price_millimes)}</span>
                {p.best_original_price && p.best_original_price > p.min_price_millimes ? (
                  <span className="text-xs text-muted-foreground line-through tabular">{formatTnd(p.best_original_price)}</span>
                ) : null}
              </div>
              <div className="mt-1 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                <span className="truncate">
                  {inStock ? (p.best_merchant ? `chez ${p.best_merchant}` : "") : <span className="text-destructive">Indisponible</span>}
                </span>
                <span className="shrink-0 tabular">
                  {p.offer_count} offre{p.offer_count > 1 ? "s" : ""}
                </span>
              </div>
              {spread > 0 ? (
                <div className="mt-1.5 text-[11px] font-medium text-primary tabular">Jusqu’à {formatTnd(spread)} d’écart</div>
              ) : null}
            </>
          ) : (
            <span className="text-sm text-muted-foreground">Prix non disponible</span>
          )}
        </div>
      </div>
    </Link>
  );
}

const GRID = "grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4 xl:grid-cols-5";
const GRID_SIDEBAR = "grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 xl:grid-cols-4";

export function ProductGrid({ items, priorityCount = 0, withSidebar }: { items: ProductCardData[]; priorityCount?: number; withSidebar?: boolean }) {
  return (
    <div className={withSidebar ? GRID_SIDEBAR : GRID}>
      {items.map((p, i) => (
        <ProductCard key={p.id} p={p} priority={i < priorityCount} />
      ))}
    </div>
  );
}

export function ProductGridSkeleton({ count = 10, withSidebar }: { count?: number; withSidebar?: boolean }) {
  return (
    <div className={withSidebar ? GRID_SIDEBAR : GRID} aria-busy="true" aria-label="Chargement des produits">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="overflow-hidden rounded-xl border bg-card">
          <div className="aspect-square animate-pulse bg-muted" />
          <div className="space-y-2 p-3">
            <div className="h-3 w-1/3 animate-pulse rounded bg-muted" />
            <div className="h-4 w-full animate-pulse rounded bg-muted" />
            <div className="h-4 w-2/3 animate-pulse rounded bg-muted" />
            <div className="h-5 w-1/2 animate-pulse rounded bg-muted" />
          </div>
        </div>
      ))}
    </div>
  );
}
