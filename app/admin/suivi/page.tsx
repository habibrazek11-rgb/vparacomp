import { ArrowDown, ArrowUp, ExternalLink, Package, Swords, TrendingDown, TrendingUp } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PriceApplyForm } from "@/components/admin/price-apply";
import { AdminPageHeader, Empty, KpiSkeleton, KpiTile, LinkPager, Panel } from "@/components/admin/ui";
import { DatabaseUnavailable } from "@/components/common/states";
import { Button } from "@/components/ui/button";
import { hasRole, requireRole } from "@/lib/auth/session";
import { formatNumber, relativeTime } from "@/lib/format";
import { formatPercent, formatPercentDiff, formatTnd, formatTndDiff } from "@/lib/money";
import { getCompetitorMoves, getMerchantOptions, parseMoveFilters, type MoveRow } from "@/lib/queries/pricing";
import { load } from "@/lib/queries/safe";
import { requestTime } from "@/lib/request-time";
import { parseSafeHttpUrl } from "@/lib/security/url";
import { cn } from "@/lib/utils";
import { shopConfigured } from "@/lib/verapara/shop";

export const metadata: Metadata = { title: "Suivi concurrents" };

type SP = Promise<Record<string, string | string[] | undefined>>;

export default function SuiviPage({ searchParams }: PageProps<"/admin/suivi">) {
  return (
    <>
      <AdminPageHeader
        title="Suivi des prix concurrents"
        description="Chaque hausse ou baisse de prix d’un concurrent sur un produit que VeraPara vend, avec le prix VeraPara, votre coût d’achat et le nouveau prix proposé. Les prix sont relevés à chaque synchronisation des boutiques."
      />
      <Suspense fallback={<KpiSkeleton count={4} />}>
        <Moves searchParams={searchParams} />
      </Suspense>
    </>
  );
}

function qs(sp: Record<string, string | string[] | undefined>, patch: Record<string, string | null>) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) if (typeof v === "string" && v && k !== "page") q.set(k, v);
  for (const [k, v] of Object.entries(patch)) {
    if (v === null || v === "all") q.delete(k);
    else q.set(k, v);
  }
  const s = q.toString();
  return s ? `?${s}` : "";
}

async function Moves({ searchParams }: { searchParams: SP }) {
  const user = await requireRole("analyst");
  const canApply = hasRole(user, "admin") && shopConfigured();
  const sp = await searchParams;
  const f = parseMoveFilters(sp);
  const r = await load(async () => {
    const [moves, merchants] = await Promise.all([getCompetitorMoves(f), getMerchantOptions()]);
    return { ...moves, merchants };
  });
  if (!r.ok) return <DatabaseUnavailable error={r.error === "unavailable" ? r.message : undefined} />;
  const { kpis: k, items } = r.data;
  const href = (patch: Record<string, string | null>) => `/admin/suivi${qs(sp, patch)}`;
  const now = requestTime();
  const period = f.days === 1 ? "24 h" : `${f.days} jours`;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiTile label={`Baisses (${period})`} value={formatNumber(k.down)} hint="un concurrent a baissé son prix" icon={TrendingDown} href={href({ direction: "down", impact: null })} tone={k.down ? "bad" : "neutral"} />
        <KpiTile label={`Hausses (${period})`} value={formatNumber(k.up)} hint="un concurrent a augmenté son prix" icon={TrendingUp} href={href({ direction: "up", impact: null })} tone="good" />
        <KpiTile
          label="Passés sous VeraPara"
          value={formatNumber(k.nowBelow)}
          hint="le concurrent était plus cher, il est maintenant moins cher que vous"
          icon={Swords}
          href={href({ impact: "crossed", direction: "down" })}
          tone={k.nowBelow ? "bad" : "neutral"}
        />
        <KpiTile label="Produits concernés" value={formatNumber(k.products)} hint="produits VeraPara avec au moins un mouvement" icon={Package} href={href({ direction: null, impact: null })} />
      </div>

      <Panel>
        <div className="space-y-3 border-b p-4">
          <form method="get" className="flex flex-wrap items-end gap-2">
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              Sens
              <select name="direction" defaultValue={f.direction} className="h-9 rounded-lg border bg-background px-2 text-sm text-foreground">
                <option value="all">Hausses et baisses</option>
                <option value="down">Baisses</option>
                <option value="up">Hausses</option>
              </select>
            </label>
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              Concurrent
              <select name="merchant" defaultValue={f.merchant ?? ""} className="h-9 rounded-lg border bg-background px-2 text-sm text-foreground">
                <option value="">Tous</option>
                {r.data.merchants.map((m) => (
                  <option key={m.slug} value={m.slug}>
                    {m.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              Période
              <select name="days" defaultValue={String(f.days)} className="h-9 rounded-lg border bg-background px-2 text-sm text-foreground">
                <option value="1">24 h</option>
                <option value="7">7 jours</option>
                <option value="14">14 jours</option>
                <option value="30">30 jours</option>
                <option value="90">90 jours</option>
              </select>
            </label>
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              Impact
              <select name="impact" defaultValue={f.impact} className="h-9 rounded-lg border bg-background px-2 text-sm text-foreground">
                <option value="all">Tous les mouvements</option>
                <option value="crossed">A franchi le prix VeraPara</option>
              </select>
            </label>
            <Button type="submit" size="sm" className="h-9">
              Filtrer
            </Button>
            <Link href="/admin/tarifs?view=moved" className="ms-auto text-sm text-primary hover:underline">
              Vue par produit →
            </Link>
          </form>
        </div>

        {items.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[72rem] text-sm">
              <thead className="bg-secondary/50 text-xs text-muted-foreground">
                <tr>
                  <th className="px-4 py-2 text-start font-medium">Quand</th>
                  <th className="px-2 py-2 text-start font-medium">Produit · concurrent</th>
                  <th className="px-2 py-2 text-end font-medium">Ancien → nouveau</th>
                  <th className="px-2 py-2 text-end font-medium">VeraPara · coût</th>
                  <th className="px-2 py-2 text-end font-medium">Prix proposé</th>
                  <th className="px-4 py-2 text-end font-medium">{canApply ? "Appliquer" : ""}</th>
                </tr>
              </thead>
              <tbody>
                {items.map((m) => (
                  <MoveLine key={m.history_id} m={m} now={now} canApply={canApply} />
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty>Aucun changement de prix concurrent sur cette période. Les mouvements apparaissent après chaque synchronisation des boutiques.</Empty>
        )}
        <LinkPager page={r.data.page} pageCount={r.data.pageCount} basePath="/admin/suivi" sp={sp} />
      </Panel>
    </div>
  );
}

function MoveLine({ m, now, canApply }: { m: MoveRow; now: number; canApply: boolean }) {
  const down = m.new_price < m.old_price;
  const url = parseSafeHttpUrl(m.merchant_url)?.toString();
  const s = m.suggestion;
  const delta = s.suggestedMillimes !== null ? s.suggestedMillimes - m.own_price : 0;
  return (
    <tr className="border-t align-top">
      <td className="px-4 py-2.5 text-xs whitespace-nowrap text-muted-foreground">{relativeTime(m.recorded_at, now)}</td>
      <td className="max-w-[24rem] px-2 py-2.5">
        <Link href={`/produit/${m.slug}`} className="line-clamp-2 font-medium hover:text-primary" title={m.name}>
          {m.name}
        </Link>
        <span className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
          {url ? (
            <a href={url} target="_blank" rel="nofollow noopener noreferrer" className="inline-flex items-center gap-0.5 hover:underline">
              {m.merchant} <ExternalLink className="size-3" aria-hidden />
            </a>
          ) : (
            m.merchant
          )}
          {!m.is_available ? <span className="text-destructive">· en rupture</span> : null}
          {m.crossed === "now_below" ? <span className="rounded bg-destructive/10 px-1 font-semibold text-destructive">passe sous VeraPara</span> : null}
          {m.crossed === "now_above" ? <span className="rounded bg-primary/10 px-1 font-semibold text-primary">repasse au-dessus de VeraPara</span> : null}
        </span>
      </td>
      <td className="px-2 py-2.5 text-end tabular whitespace-nowrap">
        <span className="text-muted-foreground">{formatTnd(m.old_price)}</span> → <span className="font-semibold">{formatTnd(m.new_price)}</span>
        <span className={cn("flex items-center justify-end gap-0.5 text-xs", down ? "text-destructive" : "text-primary")}>
          {down ? <ArrowDown className="size-3" aria-hidden /> : <ArrowUp className="size-3" aria-hidden />}
          {formatPercentDiff(m.changePercent)}
        </span>
      </td>
      <td className="px-2 py-2.5 text-end tabular whitespace-nowrap">
        <span className="font-medium">{formatTnd(m.own_price)}</span>
        <span className="block text-xs text-muted-foreground">
          coût {formatTnd(m.cost)}
          {s.marginPercent !== null ? ` · marge ${formatPercent(s.marginPercent)}` : ""}
        </span>
        <span className="block text-xs text-muted-foreground">min. marché {formatTnd(m.market_min)}</span>
      </td>
      <td className="px-2 py-2.5 text-end whitespace-nowrap">
        <span className="font-semibold tabular">{formatTnd(s.suggestedMillimes)}</span>
        <span className={cn("block text-xs tabular", delta < 0 ? "text-destructive" : delta > 0 ? "text-primary" : "text-muted-foreground")}>
          {delta ? formatTndDiff(delta) : "conserver"}
          {s.floorApplied ? " (plancher)" : ""}
        </span>
      </td>
      <td className="px-4 py-2.5">
        {canApply && delta ? (
          <PriceApplyForm key={`${m.own_price}-${s.suggestedMillimes}`} productId={m.product_id} name={m.name} currentMillimes={m.own_price} suggestedMillimes={s.suggestedMillimes} costMillimes={m.cost} />
        ) : null}
      </td>
    </tr>
  );
}
