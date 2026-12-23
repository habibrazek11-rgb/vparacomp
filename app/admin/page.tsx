import { ArrowDownRight, ArrowUpRight, Download, GitCompareArrows, PackageSearch, Trophy, TriangleAlert } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { AdminPageHeader, Empty, KpiSkeleton, KpiTile, Panel, PositionBadge, TableSkeleton } from "@/components/admin/ui";
import { DatabaseUnavailable } from "@/components/common/states";
import { Button } from "@/components/ui/button";
import { requireRole } from "@/lib/auth/session";
import { formatDateTime, formatNumber, relativeTime } from "@/lib/format";
import { formatPercentDiff, formatTnd, formatTndDiff } from "@/lib/money";
import { getAdminCounts, getCompetitorPriceChanges, getCompetitorRanking, getComparison, getDashboardKpis, parseComparisonFilters } from "@/lib/queries/admin";
import { load } from "@/lib/queries/safe";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Vue d’ensemble" };

export default function AdminHome() {
  return (
    <>
      <AdminPageHeader
        title="VeraPara face au marché"
        description="Positionnement prix de VeraPara sur les produits également vendus par les parapharmacies suivies. Prix concurrents : offres en stock uniquement."
        actions={
          <Button asChild variant="outline" size="sm">
            <a href="/api/admin/export?kind=comparison">
              <Download className="size-4" aria-hidden /> Exporter (CSV)
            </a>
          </Button>
        }
      />
      <Suspense fallback={<KpiSkeleton count={8} />}>
        <Kpis />
      </Suspense>
      <div className="mt-6 grid gap-6 xl:grid-cols-2">
        <Panel
          title="Concurrent moins cher : plus gros écarts"
          description="Écart relatif au prix concurrent le plus bas"
          actions={
            <Link href="/admin/prix?position=beaten&sort=gap_pct_desc" className="text-xs font-medium text-primary hover:underline">
              Tout voir
            </Link>
          }
        >
          <Suspense fallback={<TableSkeleton />}>
            <TopGaps />
          </Suspense>
        </Panel>
        <Panel title="Concurrents les plus agressifs" description="Sur les produits vendus à la fois par VeraPara et par le concurrent">
          <Suspense fallback={<TableSkeleton />}>
            <Ranking />
          </Suspense>
        </Panel>
      </div>
      <Panel className="mt-6" title="Changements de prix récents chez les concurrents" description="14 derniers jours, produits également vendus par VeraPara">
        <Suspense fallback={<TableSkeleton />}>
          <Changes />
        </Suspense>
      </Panel>
    </>
  );
}

async function Kpis() {
  await requireRole("analyst");
  const r = await load(() => Promise.all([getDashboardKpis(), getAdminCounts()]));
  if (!r.ok) return <DatabaseUnavailable error={r.error === "unavailable" ? r.message : undefined} />;
  const [k, c] = r.data;
  const compared = k.with_competitors;
  const pct = (n: number) => (compared ? Math.round((n / compared) * 100) : 0);
  return (
    <>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiTile
          label="Produits VeraPara comparables"
          value={formatNumber(compared)}
          hint={`sur ${formatNumber(k.matched)} produits VeraPara suivis`}
          icon={GitCompareArrows}
        />
        <KpiTile label="VeraPara le moins cher" value={formatNumber(k.cheapest)} hint={`${pct(k.cheapest)} % des produits comparables`} icon={Trophy} tone="good" href="/admin/prix?position=cheapest" />
        <KpiTile
          label="Un concurrent est moins cher"
          value={formatNumber(k.beaten)}
          hint={k.avg_gap_pct_beaten !== null ? `écart moyen ${formatPercentDiff(k.avg_gap_pct_beaten)}` : `${pct(k.beaten)} % des produits comparables`}
          icon={TriangleAlert}
          tone="bad"
          href="/admin/prix?position=beaten"
        />
        <KpiTile label="Absents de VeraPara" value={formatNumber(k.missing_products)} hint="produits en stock chez au moins un concurrent" icon={PackageSearch} tone="warn" href="/admin/manquants" />
      </div>
      <div className="mt-3 grid gap-3 lg:grid-cols-[2fr_1fr]">
        <PositionBar k={k} />
        <div className="grid grid-cols-2 gap-3">
          <KpiTile label="Correspondances à valider" value={formatNumber(c.pending_reviews)} href="/admin/correspondances" />
          <KpiTile
            label="Synchronisations"
            value={formatNumber(c.running_jobs + c.queued_jobs)}
            hint={
              <>
                {c.running_jobs} en cours, {c.queued_jobs} en attente
                {c.failed_24h ? <span className="text-destructive"> · {c.failed_24h} échec(s) 24 h</span> : null}
              </>
            }
            href="/admin/scraping"
          />
        </div>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        Catalogue VeraPara vérifié {relativeTime(k.own_last_sync)} ({formatDateTime(k.own_last_sync)}).
      </p>
    </>
  );
}

/** One 100 % bar: share of VeraPara products by price position (labels carry the values). */
function PositionBar({ k }: { k: Awaited<ReturnType<typeof getDashboardKpis>> }) {
  const segments = [
    { key: "cheapest", label: "VeraPara moins cher", n: k.cheapest, cls: "bg-primary" },
    { key: "equal", label: "Égalité", n: k.equal, cls: "bg-chart-3" },
    { key: "beaten", label: "Concurrent moins cher", n: k.beaten, cls: "bg-destructive" },
    { key: "alone", label: "Sans concurrent", n: k.alone, cls: "bg-muted-foreground/30" },
  ];
  const total = segments.reduce((a, s) => a + s.n, 0);
  return (
    <div className="rounded-xl border bg-card p-4">
      <p className="text-xs font-medium text-muted-foreground">Répartition des {formatNumber(total)} produits VeraPara</p>
      {total ? (
        <>
          <div className="mt-3 flex h-3 gap-0.5 overflow-hidden rounded-full" role="img" aria-label={segments.map((s) => `${s.label} : ${s.n}`).join(", ")}>
            {segments.filter((s) => s.n).map((s) => (
              <div key={s.key} className={cn("h-full first:rounded-s-full last:rounded-e-full", s.cls)} style={{ width: `${(s.n / total) * 100}%` }} title={`${s.label} : ${s.n}`} />
            ))}
          </div>
          <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-xs">
            {segments.map((s) => (
              <li key={s.key} className="flex items-center gap-1.5">
                <span className={cn("size-2.5 rounded-sm", s.cls)} aria-hidden />
                <span className="text-muted-foreground">{s.label}</span>
                <span className="font-semibold tabular">{formatNumber(s.n)}</span>
                <span className="text-muted-foreground tabular">({Math.round((s.n / total) * 100)} %)</span>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="mt-2 text-sm text-muted-foreground">Aucun produit VeraPara synchronisé.</p>
      )}
    </div>
  );
}

async function TopGaps() {
  await requireRole("analyst");
  const r = await load(() => getComparison(parseComparisonFilters({ position: "beaten", sort: "gap_pct_desc" }), 10));
  if (!r.ok) return <Empty>Données indisponibles.</Empty>;
  if (!r.data.items.length) return <Empty>Aucun produit où un concurrent est moins cher.</Empty>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="text-xs text-muted-foreground">
          <tr className="border-b">
            <th className="px-4 py-2 text-start font-medium">Produit</th>
            <th className="px-2 py-2 text-end font-medium">VeraPara</th>
            <th className="px-2 py-2 text-end font-medium">Min. marché</th>
            <th className="px-4 py-2 text-end font-medium">Écart</th>
          </tr>
        </thead>
        <tbody>
          {r.data.items.map((i) => (
            <tr key={i.product_id} className="border-b last:border-0">
              <td className="max-w-[16rem] px-4 py-2">
                <Link href={`/produit/${i.slug}`} className="line-clamp-1 hover:text-primary" title={i.name}>
                  {i.name}
                </Link>
                <span className="text-xs text-muted-foreground">{i.cheapest_merchant}</span>
              </td>
              <td className="px-2 py-2 text-end tabular">{formatTnd(i.own_price)}</td>
              <td className="px-2 py-2 text-end tabular">{formatTnd(i.market_min)}</td>
              <td className="px-4 py-2 text-end font-medium text-destructive tabular whitespace-nowrap">
                {formatTndDiff(i.suggestion.diffMillimes ?? 0)}
                <span className="block text-xs font-normal">{formatPercentDiff(i.suggestion.diffPercent)}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

async function Ranking() {
  await requireRole("analyst");
  const r = await load(() => getCompetitorRanking());
  if (!r.ok) return <Empty>Données indisponibles.</Empty>;
  if (!r.data.length) return <Empty>Aucun produit en commun avec les concurrents pour le moment.</Empty>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="text-xs text-muted-foreground">
          <tr className="border-b">
            <th className="px-4 py-2 text-start font-medium">Concurrent</th>
            <th className="px-2 py-2 text-end font-medium">En commun</th>
            <th className="px-2 py-2 text-end font-medium">Moins cher que VeraPara</th>
            <th className="px-4 py-2 text-end font-medium">Écart moyen</th>
          </tr>
        </thead>
        <tbody>
          {r.data.map((c) => (
            <tr key={c.slug} className="border-b last:border-0">
              <td className="px-4 py-2 font-medium">
                <Link href={`/admin/prix?competitor=${c.slug}&position=beaten`} className="hover:text-primary">
                  {c.name}
                </Link>
              </td>
              <td className="px-2 py-2 text-end tabular">{formatNumber(c.shared)}</td>
              <td className="px-2 py-2 text-end tabular">
                {formatNumber(c.cheaper_than_own)}
                <span className="ms-1 text-xs text-muted-foreground">({c.shared ? Math.round((c.cheaper_than_own / c.shared) * 100) : 0} %)</span>
              </td>
              <td className={cn("px-4 py-2 text-end tabular", (c.avg_diff_pct ?? 0) < 0 ? "text-destructive" : "text-primary")}>
                {formatPercentDiff(c.avg_diff_pct)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="px-4 py-2 text-[11px] text-muted-foreground">Écart moyen négatif : le concurrent est en moyenne moins cher que VeraPara.</p>
    </div>
  );
}

async function Changes() {
  await requireRole("analyst");
  const r = await load(() => getCompetitorPriceChanges(14, 30));
  if (!r.ok) return <Empty>Données indisponibles.</Empty>;
  if (!r.data.length) return <Empty>Aucun changement de prix détecté sur la période. Les changements apparaissent à partir de la deuxième synchronisation.</Empty>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="text-xs text-muted-foreground">
          <tr className="border-b">
            <th className="px-4 py-2 text-start font-medium">Date</th>
            <th className="px-2 py-2 text-start font-medium">Concurrent</th>
            <th className="px-2 py-2 text-start font-medium">Produit</th>
            <th className="px-2 py-2 text-end font-medium">Ancien</th>
            <th className="px-2 py-2 text-end font-medium">Nouveau</th>
            <th className="px-4 py-2 text-end font-medium">VeraPara</th>
          </tr>
        </thead>
        <tbody>
          {r.data.map((c, i) => {
            const down = c.new_price < c.old_price;
            const undercuts = c.own_price !== null && c.new_price < c.own_price;
            return (
              <tr key={i} className="border-b last:border-0">
                <td className="px-4 py-2 whitespace-nowrap text-muted-foreground">{formatDateTime(c.recorded_at)}</td>
                <td className="px-2 py-2 whitespace-nowrap">{c.merchant}</td>
                <td className="max-w-[20rem] px-2 py-2">
                  <Link href={`/produit/${c.product_slug}`} className="line-clamp-1 hover:text-primary" title={c.product_name}>
                    {c.product_name}
                  </Link>
                </td>
                <td className="px-2 py-2 text-end text-muted-foreground tabular">{formatTnd(c.old_price)}</td>
                <td className={cn("px-2 py-2 text-end font-medium tabular whitespace-nowrap", down ? "text-destructive" : "text-primary")}>
                  {down ? <ArrowDownRight className="me-0.5 inline size-3.5" aria-label="baisse" /> : <ArrowUpRight className="me-0.5 inline size-3.5" aria-label="hausse" />}
                  {formatTnd(c.new_price)}
                </td>
                <td className="px-4 py-2 text-end tabular whitespace-nowrap">
                  {formatTnd(c.own_price)}
                  {undercuts ? (
                    <span className="ms-1.5">
                      <PositionBadge position="beaten" />
                    </span>
                  ) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
