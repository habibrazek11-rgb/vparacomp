import { AlertTriangle, ArrowUpRight, Ban, Clock, PackageX, Trophy, Truck } from "lucide-react";
import { relativeTime, formatDateTime, isStale } from "@/lib/format";
import { formatTnd } from "@/lib/money";
import type { OfferRow } from "@/lib/queries/catalog";
import { parseSafeHttpUrl } from "@/lib/security/url";
import { cn } from "@/lib/utils";

export type OfferState = "available" | "out_of_stock" | "gone";

export interface ShippingInfo {
  fee: number | null;
  total: number | null;
  source: "offer" | "merchant" | null;
}

export function offerState(o: OfferRow): OfferState {
  if (o.status !== "active") return "gone";
  return o.is_available ? "available" : "out_of_stock";
}

/**
 * Shipping is only shown when verified: either published on the product page
 * itself (structured data) or entered and verified by an administrator.
 */
export function shippingFor(o: OfferRow): ShippingInfo {
  if (o.price_millimes === null) return { fee: null, total: null, source: null };
  if (o.shipping_fee_millimes !== null) return { fee: o.shipping_fee_millimes, total: o.price_millimes + o.shipping_fee_millimes, source: "offer" };
  if (o.merchant_shipping_fee !== null && o.shipping_verified_at) {
    const free = o.free_shipping_threshold !== null && o.price_millimes >= o.free_shipping_threshold;
    const fee = free ? 0 : o.merchant_shipping_fee;
    return { fee, total: o.price_millimes + fee, source: "merchant" };
  }
  return { fee: null, total: null, source: null };
}

/** Outbound link only to the merchant's own (allow-listed) hosts. */
export function safeOfferUrl(o: OfferRow): string | null {
  return parseSafeHttpUrl(o.url, o.merchant_allowed_hosts)?.toString() ?? null;
}

/** Cheapest available offer, preferring recently verified prices. */
export function pickBest(offers: OfferRow[], staleAfterHours: number, now: number): OfferRow | null {
  const available = offers.filter((o) => offerState(o) === "available" && o.price_millimes !== null);
  const fresh = available.filter((o) => !isStale(o.last_checked_at, staleAfterHours, now));
  const pool = fresh.length ? fresh : available;
  return pool.reduce<OfferRow | null>((best, o) => (!best || o.price_millimes! < best.price_millimes! ? o : best), null);
}

export function OfferTable({ offers, staleAfterHours, now }: { offers: OfferRow[]; staleAfterHours: number; now: number }) {
  const best = pickBest(offers, staleAfterHours, now);
  const ordered = [...offers].sort((a, b) => {
    const rank = (o: OfferRow) => (o.id === best?.id ? 0 : { available: 1, out_of_stock: 2, gone: 3 }[offerState(o)]);
    return rank(a) - rank(b) || (a.price_millimes ?? Infinity) - (b.price_millimes ?? Infinity);
  });
  const anyShipping = offers.some((o) => shippingFor(o).source);

  return (
    <div className="overflow-hidden rounded-xl border bg-card">
      <ul className="divide-y" aria-label="Offres des marchands, du moins cher au plus cher">
        {ordered.map((o) => (
          <OfferItem key={o.id} o={o} isBest={o.id === best?.id} staleAfterHours={staleAfterHours} now={now} bestPrice={best?.price_millimes ?? null} />
        ))}
      </ul>
      {!anyShipping ? (
        <p className="flex items-center gap-1.5 border-t bg-secondary/40 px-4 py-2.5 text-xs text-muted-foreground">
          <Truck className="size-3.5 shrink-0" aria-hidden /> Prix produit hors livraison. Les frais de livraison n’ont pas pu être vérifiés pour ces marchands.
        </p>
      ) : null}
    </div>
  );
}

function OfferItem({ o, isBest, staleAfterHours, now, bestPrice }: { o: OfferRow; isBest: boolean; staleAfterHours: number; now: number; bestPrice: number | null }) {
  const state = offerState(o);
  const stale = state !== "gone" && isStale(o.last_checked_at, staleAfterHours, now);
  const ship = shippingFor(o);
  const href = safeOfferUrl(o);
  const extra = bestPrice !== null && o.price_millimes !== null && state === "available" && !isBest ? o.price_millimes - bestPrice : 0;
  const muted = state !== "available";

  return (
    <li className={cn("relative flex flex-col gap-3 p-4 sm:flex-row sm:items-center", isBest && "bg-accent/50", muted && "bg-muted/30")}>
      {isBest ? <span className="absolute inset-y-0 start-0 w-1 bg-primary" aria-hidden /> : null}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className={cn("font-semibold", muted && "text-muted-foreground")}>{o.merchant_name}</span>
          {isBest ? (
            <span className="inline-flex items-center gap-1 rounded-md bg-primary px-1.5 py-0.5 text-[11px] font-semibold text-primary-foreground">
              <Trophy className="size-3" aria-hidden /> Meilleur prix
            </span>
          ) : null}
          {state === "out_of_stock" ? (
            <span className="inline-flex items-center gap-1 rounded-md bg-secondary px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
              <PackageX className="size-3" aria-hidden /> Rupture de stock
            </span>
          ) : null}
          {state === "gone" ? (
            <span className="inline-flex items-center gap-1 rounded-md bg-secondary px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
              <Ban className="size-3" aria-hidden /> N’est plus proposé
            </span>
          ) : null}
          {stale ? (
            <span className="inline-flex items-center gap-1 rounded-md bg-warning/15 px-1.5 py-0.5 text-[11px] font-medium text-warning-foreground">
              <AlertTriangle className="size-3" aria-hidden /> Prix à confirmer
            </span>
          ) : null}
        </div>
        <p className="mt-0.5 line-clamp-1 text-xs text-muted-foreground" title={o.title}>
          {o.title}
          {o.variants?.length ? ` · ${o.variants.length} variante${o.variants.length > 1 ? "s" : ""}` : ""}
        </p>
        <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1" title={formatDateTime(o.last_checked_at)}>
            <Clock className="size-3" aria-hidden />
            {state === "gone" ? "Dernière présence" : "Vérifié"} {relativeTime(o.last_checked_at, now)}
          </span>
          <span className="inline-flex items-center gap-1">
            <Truck className="size-3" aria-hidden />
            {ship.source === null
              ? "Livraison non vérifiée"
              : ship.fee === 0
                ? "Livraison offerte"
                : `Livraison ${formatTnd(ship.fee)}`}
          </span>
        </p>
      </div>

      <div className="flex items-center justify-between gap-4 sm:justify-end">
        <div className="text-end">
          <div className="flex items-baseline justify-end gap-2">
            {o.original_price_millimes && o.price_millimes && o.original_price_millimes > o.price_millimes ? (
              <span className="text-xs text-muted-foreground line-through tabular">{formatTnd(o.original_price_millimes)}</span>
            ) : null}
            <span className={cn("text-lg font-bold tabular", isBest && "text-primary", muted && "text-muted-foreground")}>
              {o.price_millimes !== null ? formatTnd(o.price_millimes) : "—"}
            </span>
          </div>
          {ship.total !== null && state === "available" ? (
            <p className="text-[11px] text-muted-foreground tabular">Total livré : {formatTnd(ship.total)}</p>
          ) : null}
          {extra > 0 ? <p className="text-[11px] text-muted-foreground tabular">+{formatTnd(extra)} vs meilleur prix</p> : null}
        </div>
        {href ? (
          <a
            href={href}
            target="_blank"
            rel="nofollow noopener noreferrer sponsored"
            className={cn(
              "inline-flex h-9 shrink-0 items-center gap-1 rounded-lg px-3 text-sm font-medium transition-colors",
              isBest ? "bg-primary text-primary-foreground hover:bg-primary/90" : "border bg-card hover:bg-accent",
            )}
            aria-label={`Voir l’offre chez ${o.merchant_name} (nouvel onglet)`}
          >
            Voir <ArrowUpRight className="size-3.5 rtl:-scale-x-100" aria-hidden />
          </a>
        ) : null}
      </div>
    </li>
  );
}
