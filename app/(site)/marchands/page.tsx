import { ExternalLink, Store, Truck } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { DatabaseUnavailable, EmptyState, PageHeader } from "@/components/common/states";
import { formatNumber, relativeTime } from "@/lib/format";
import { formatTnd } from "@/lib/money";
import type { MerchantSummary } from "@/lib/queries/catalog";
import { cachedMerchants } from "@/lib/queries/public";
import { load } from "@/lib/queries/safe";

export const metadata: Metadata = {
  title: "Parapharmacies comparées",
  description: "Les parapharmacies en ligne tunisiennes suivies par le comparateur : nombre de produits, promotions, fréquence de mise à jour.",
  alternates: { canonical: "/marchands" },
};

export default function MerchantsPage() {
  return (
    <div className="container-page py-8">
      <PageHeader
        title="Parapharmacies comparées"
        description="Les prix sont relevés sur les catalogues publics de chaque site, dans le respect de leurs règles d’accès."
      />
      <Suspense fallback={<div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{Array.from({ length: 6 }, (_, i) => <div key={i} className="h-48 animate-pulse rounded-xl bg-muted" />)}</div>}>
        <MerchantList />
      </Suspense>
    </div>
  );
}

async function MerchantList() {
  const r = await load(() => cachedMerchants());
  if (!r.ok) return <DatabaseUnavailable error={r.error === "unavailable" ? r.message : undefined} />;
  if (!r.data.length) return <EmptyState icon={Store} title="Aucun marchand" />;
  return (
    <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {r.data.map((m) => (
        <li key={m.slug}>
          <MerchantCard m={m} />
        </li>
      ))}
    </ul>
  );
}

function MerchantCard({ m }: { m: MerchantSummary }) {
  const host = new URL(m.base_url).hostname.replace(/^www\./, "");
  return (
    <div className="flex h-full flex-col rounded-xl border bg-card p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <Link href={`/marchands/${m.slug}`} className="text-base font-semibold hover:text-primary">
            {m.name}
          </Link>
          <a href={m.base_url} target="_blank" rel="nofollow noopener noreferrer" className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
            {host} <ExternalLink className="size-3" aria-hidden />
          </a>
        </div>
        {m.connection_status === "blocked" || m.connection_status === "error" ? (
          <span className="rounded-md bg-destructive/10 px-2 py-0.5 text-xs font-medium text-destructive">Mise à jour interrompue</span>
        ) : null}
      </div>
      <dl className="mt-4 grid grid-cols-3 gap-3 text-center">
        <Stat label="offres" value={formatNumber(m.offers)} />
        <Stat label="en stock" value={formatNumber(m.in_stock)} />
        <Stat label="en promo" value={formatNumber(m.promos)} />
      </dl>
      <div className="mt-4 space-y-1.5 border-t pt-3 text-xs text-muted-foreground">
        <p>
          Le moins cher sur <span className="font-semibold text-foreground tabular">{formatNumber(m.cheapest_count)}</span> produits comparés
        </p>
        <p className="flex items-center gap-1.5">
          <Truck className="size-3.5" aria-hidden />
          {m.shipping_fee_millimes !== null && m.shipping_verified_at
            ? `Livraison ${formatTnd(m.shipping_fee_millimes)}${m.free_shipping_threshold_millimes ? `, offerte dès ${formatTnd(m.free_shipping_threshold_millimes)}` : ""}`
            : "Frais de livraison non vérifiés"}
        </p>
        <p>Prix vérifiés {relativeTime(m.last_checked)}</p>
      </div>
      <Link href={`/marchands/${m.slug}`} className="mt-4 text-sm font-medium text-primary hover:underline">
        Voir les produits
      </Link>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-secondary/60 py-2">
      <dd className="text-base font-bold tabular">{value}</dd>
      <dt className="text-[11px] text-muted-foreground">{label}</dt>
    </div>
  );
}
