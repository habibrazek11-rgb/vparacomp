import { Bell, BellRing } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { DatabaseUnavailable, EmptyState, PageHeader } from "@/components/common/states";
import { ProductImage } from "@/components/product/product-image";
import { requireUser } from "@/lib/auth/session";
import { formatDate, relativeTime } from "@/lib/format";
import { formatTnd } from "@/lib/money";
import { load } from "@/lib/queries/safe";
import { getAlerts } from "@/lib/queries/user";
import { AlertActions, MarkSeen } from "./alert-actions";

export const metadata: Metadata = { title: "Mes alertes de prix", robots: { index: false } };

export default function AlertsPage() {
  return (
    <div className="container-page py-8">
      <PageHeader
        title="Mes alertes de prix"
        description="Vous êtes prévenu ici dès qu’un marchand propose le produit en stock sous votre prix cible (vérification à chaque mise à jour des prix)."
      />
      <Suspense fallback={<div className="space-y-3">{Array.from({ length: 4 }, (_, i) => <div key={i} className="h-20 animate-pulse rounded-xl bg-muted" />)}</div>}>
        <Alerts />
      </Suspense>
    </div>
  );
}

async function Alerts() {
  const user = await requireUser("/alertes");
  const r = await load(() => getAlerts(user.id));
  if (!r.ok) return <DatabaseUnavailable error={r.error === "unavailable" ? r.message : undefined} />;
  if (!r.data.length)
    return (
      <EmptyState
        icon={Bell}
        title="Aucune alerte"
        description="Sur la fiche d’un produit, cliquez sur « Alerte de prix » et indiquez le prix que vous souhaitez payer."
        action={{ href: "/produits", label: "Parcourir les produits" }}
      />
    );
  const unseen = r.data.some((a) => a.triggered_at && !a.seen_at);
  return (
    <>
      {unseen ? <MarkSeen /> : null}
      <ul className="space-y-3">
        {r.data.map((a) => {
          const reached = Boolean(a.triggered_at);
          const fresh = reached && !a.seen_at;
          return (
            <li key={a.product_id} className={`flex items-center gap-4 rounded-xl border bg-card p-3 ${fresh ? "border-primary/50 bg-accent/40" : ""}`}>
              <ProductImage src={a.image_url} alt="" className="size-16 shrink-0 rounded-lg border" />
              <div className="min-w-0 flex-1">
                <Link href={`/produit/${a.slug}`} className="line-clamp-1 font-medium hover:text-primary">
                  {a.name}
                </Link>
                <p className="mt-0.5 text-sm text-muted-foreground tabular">
                  Prix cible : <span className="font-semibold text-foreground">{formatTnd(a.target_price_millimes)}</span>
                  {a.current_min ? <> · actuel : {formatTnd(a.current_min)}</> : null}
                  {a.in_stock_offer_count === 0 ? " · aucune offre en stock" : null}
                </p>
                {reached ? (
                  <p className="mt-0.5 inline-flex items-center gap-1 text-xs font-medium text-primary">
                    <BellRing className="size-3.5" aria-hidden />
                    Atteint {relativeTime(a.triggered_at)} : {formatTnd(a.triggered_price_millimes)}
                    {a.triggered_merchant ? ` chez ${a.triggered_merchant}` : ""}
                  </p>
                ) : (
                  <p className="mt-0.5 text-xs text-muted-foreground">Créée le {formatDate(a.created_at)}</p>
                )}
              </div>
              <AlertActions productId={a.product_id} />
            </li>
          );
        })}
      </ul>
      <p className="mt-6 text-xs text-muted-foreground">
        Les notifications par e-mail ne sont pas encore activées : les alertes atteintes apparaissent sur cette page et dans le menu de votre compte.
      </p>
    </>
  );
}
