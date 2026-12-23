import { AlertTriangle, ArrowRight, Check, ExternalLink, Sparkles, Split, X } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ActionButton, MoveOfferForm } from "@/components/admin/action-button";
import { AdminPageHeader, Empty, LinkPager, Panel, ScopeTabs, TableSkeleton } from "@/components/admin/ui";
import { DatabaseUnavailable } from "@/components/common/states";
import { ProductImage } from "@/components/product/product-image";
import { approveMatchAction, autoReviewMatchesAction, detachOfferAction, enqueueMatchingAction, moveOfferAction, rejectMatchAction } from "@/lib/actions/admin";
import { requireRole } from "@/lib/auth/session";
import { formatNumber } from "@/lib/format";
import { formatTnd } from "@/lib/money";
import { getReviewQueue } from "@/lib/queries/admin";
import { load } from "@/lib/queries/safe";
import { parseSafeHttpUrl } from "@/lib/security/url";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Correspondances" };

export default function MatchesPage({ searchParams }: PageProps<"/admin/correspondances">) {
  return (
    <>
      <AdminPageHeader
        title="Correspondances à valider"
        description="Seuls les vrais doutes restent ici : les correspondances évidentes (mêmes mots, même contenance, prix proche) sont validées automatiquement après chaque synchronisation, et les contenances clairement différentes sont refusées. Chaque carte indique pourquoi elle reste à vérifier. Une décision manuelle n’est plus modifiée par le rapprochement automatique."
        actions={
          <div className="flex gap-2">
            <ActionButton action={autoReviewMatchesAction} variant="default">
              <Sparkles className="size-4" aria-hidden /> Valider les évidentes
            </ActionButton>
            <ActionButton action={enqueueMatchingAction} variant="outline">
              Relancer le rapprochement
            </ActionButton>
          </div>
        }
      />
      <Suspense fallback={<Panel><TableSkeleton rows={10} /></Panel>}>
        <Queue searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function Queue({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireRole("analyst");
  const sp = await searchParams;
  const page = Math.min(1000, Math.max(1, Number(sp.page) || 1));
  const scope = sp.scope === "all" ? "all" : "verapara";
  const r = await load(() => getReviewQueue(page, 30, scope));
  if (!r.ok) return <DatabaseUnavailable error={r.error === "unavailable" ? r.message : undefined} />;
  const { items, total, pageCount } = r.data;
  return (
    <Panel
      title={`${formatNumber(total)} proposition${total > 1 ? "s" : ""} en attente`}
      description={scope === "verapara" ? "Produits vendus sur verapara.tn uniquement · triées par score" : "Tout le catalogue · triées par score"}
      actions={<ScopeTabs scope={scope} basePath="/admin/correspondances" />}
    >
      {items.length ? (
        <ul className="divide-y">
          {items.map((m) => {
            const offerUrl = parseSafeHttpUrl(m.offer_url)?.toString();
            const ref = m.candidate_median ?? m.candidate_min_price;
            const gap = ref && m.offer_price ? Math.round(((m.offer_price - ref) / ref) * 100) : null;
            const bigGap = gap !== null && Math.abs(gap) > 30;
            return (
              <li key={m.match_id} className="grid gap-4 p-4 lg:grid-cols-[1fr_auto_1fr_auto] lg:items-center">
                <div className="flex min-w-0 gap-3">
                  <ProductImage src={m.offer_image} alt="" className="size-14 shrink-0 rounded-md border" />
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Offre · {m.merchant}</p>
                    <p className="line-clamp-2 text-sm font-medium" title={m.offer_title}>
                      {m.offer_title}
                    </p>
                    <p className="text-xs text-muted-foreground tabular">
                      {formatTnd(m.offer_price)}
                      {m.offer_gtin ? ` · EAN ${m.offer_gtin}` : ""}
                      {offerUrl ? (
                        <a href={offerUrl} target="_blank" rel="nofollow noopener noreferrer" className="ms-2 inline-flex items-center gap-0.5 text-primary hover:underline">
                          voir <ExternalLink className="size-3" aria-hidden />
                        </a>
                      ) : null}
                    </p>
                    {m.current_product_slug ? (
                      <p className="text-xs text-muted-foreground">
                        Actuellement :{" "}
                        <Link href={`/produit/${m.current_product_slug}`} className="hover:text-primary">
                          produit #{m.current_product_id}
                        </Link>{" "}
                        ({m.current_offer_count} offre{(m.current_offer_count ?? 0) > 1 ? "s" : ""})
                      </p>
                    ) : null}
                  </div>
                </div>
                <div className="flex flex-col items-center text-center">
                  <ArrowRight className="hidden size-4 text-muted-foreground lg:block rtl:rotate-180" aria-hidden />
                  <span className="text-lg font-bold tabular">{Math.round(m.score * 100)} %</span>
                  <span className="max-w-[12rem] text-[11px] text-muted-foreground">{m.reasons.join(" · ")}</span>
                  {m.review_reason && !m.review_reason.startsWith("écart de prix") ? (
                    <span className="mt-1 inline-flex max-w-[13rem] items-center gap-1 rounded-md bg-warning/15 px-1.5 py-0.5 text-[11px] font-medium text-warning-foreground">
                      <AlertTriangle className="size-3 shrink-0" aria-hidden /> {m.review_reason}
                    </span>
                  ) : null}
                  {gap !== null ? (
                    <span className={cn("mt-1 rounded-md px-1.5 py-0.5 text-[11px] font-semibold tabular", bigGap ? "bg-destructive/10 text-destructive" : "text-muted-foreground")}>
                      écart de prix {gap > 0 ? "+" : ""}
                      {gap} %
                    </span>
                  ) : null}
                </div>
                <div className="flex min-w-0 gap-3">
                  <ProductImage src={m.candidate_image} alt="" className="size-14 shrink-0 rounded-md border" />
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Produit proposé · #{m.candidate_id}</p>
                    <Link href={`/produit/${m.candidate_slug}`} className="line-clamp-2 text-sm font-medium hover:text-primary" title={m.candidate_name}>
                      {m.candidate_name}
                    </Link>
                    <p className="text-xs text-muted-foreground tabular">
                      {m.candidate_offer_count} offre{m.candidate_offer_count > 1 ? "s" : ""} · dès {formatTnd(m.candidate_min_price)}
                      {m.candidate_gtin ? ` · EAN ${m.candidate_gtin}` : ""}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 lg:flex-col lg:items-stretch">
                  <ActionButton action={approveMatchAction.bind(null, m.match_id)} variant="default">
                    <Check className="size-4" aria-hidden /> Même produit
                  </ActionButton>
                  <ActionButton action={rejectMatchAction.bind(null, m.match_id)}>
                    <X className="size-4" aria-hidden /> Différent
                  </ActionButton>
                  <details className="text-xs">
                    <summary className="cursor-pointer py-1 text-muted-foreground hover:text-foreground">Autre action</summary>
                    <div className="mt-2 space-y-2">
                      <MoveOfferForm action={moveOfferAction.bind(null, m.offer_id)} />
                      <ActionButton action={detachOfferAction.bind(null, m.offer_id)} variant="ghost" confirm="Placer cette offre dans un nouveau produit distinct ?">
                        <Split className="size-4" aria-hidden /> Nouveau produit
                      </ActionButton>
                    </div>
                  </details>
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <Empty>{scope === "verapara" ? "Aucune correspondance à valider pour les produits VeraPara." : "Aucune correspondance à valider."}{" "} Les nouvelles propositions apparaissent après chaque synchronisation.</Empty>
      )}
      <LinkPager page={page} pageCount={pageCount} basePath="/admin/correspondances" sp={sp} />
    </Panel>
  );
}
