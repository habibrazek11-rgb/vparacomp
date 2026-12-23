import { Download, ExternalLink } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { AdminPageHeader, Empty, LinkPager, Panel, PositionBadge, TableSkeleton } from "@/components/admin/ui";
import { DatabaseUnavailable } from "@/components/common/states";
import { Button } from "@/components/ui/button";
import { requireRole } from "@/lib/auth/session";
import { formatNumber, relativeTime } from "@/lib/format";
import { formatPercent, formatPercentDiff, formatTnd, formatTndDiff } from "@/lib/money";
import { getComparison, parseComparisonFilters, type ComparisonFilters } from "@/lib/queries/admin";
import { listMerchants } from "@/lib/queries/catalog";
import { requestTime } from "@/lib/request-time";
import { load } from "@/lib/queries/safe";
import { parseSafeHttpUrl } from "@/lib/security/url";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Prix VeraPara" };

type SP = Promise<Record<string, string | string[] | undefined>>;

const TABS: { key: ComparisonFilters["position"]; label: string }[] = [
  { key: "all", label: "Tous" },
  { key: "beaten", label: "Concurrent moins cher" },
  { key: "cheapest", label: "VeraPara moins cher" },
  { key: "equal", label: "Égalité" },
  { key: "alone", label: "Sans concurrent" },
];

const ACTION = {
  lower: { label: "Baisser", cls: "text-destructive" },
  raise: { label: "Marge possible", cls: "text-primary" },
  keep: { label: "Conserver", cls: "text-muted-foreground" },
  none: { label: "—", cls: "text-muted-foreground" },
};

export default function PricesPage({ searchParams }: PageProps<"/admin/prix">) {
  return (
    <>
      <AdminPageHeader
        title="Prix VeraPara vs marché"
        description="Chaque produit VeraPara rapproché, comparé au prix concurrent le plus bas (en stock). Les prix suggérés sont indicatifs : aucun prix n’est modifié sur VeraPara."
      />
      <Suspense fallback={<Panel><TableSkeleton rows={12} /></Panel>}>
        <Comparison searchParams={searchParams} />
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

async function Comparison({ searchParams }: { searchParams: SP }) {
  await requireRole("analyst");
  const sp = await searchParams;
  const f = parseComparisonFilters(sp);
  const r = await load(() => Promise.all([getComparison(f), listMerchants()]));
  if (!r.ok) return <DatabaseUnavailable error={r.error === "unavailable" ? r.message : undefined} />;
  const [data, merchants] = r.data;
  const competitors = merchants.filter((m) => !m.is_own_store);
  const { rules } = data;
  const now = requestTime();

  return (
    <Panel>
      <div className="space-y-3 border-b p-4">
        <nav className="flex flex-wrap gap-1" aria-label="Position">
          {TABS.map((t) => (
            <Link
              key={t.key}
              href={`/admin/prix${qs(sp, { position: t.key })}`}
              aria-current={f.position === t.key ? "page" : undefined}
              className={cn("rounded-lg px-3 py-1.5 text-sm font-medium", f.position === t.key ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-secondary")}
            >
              {t.label}
            </Link>
          ))}
        </nav>
        <form method="get" className="flex flex-wrap items-end gap-2">
          {f.position !== "all" ? <input type="hidden" name="position" value={f.position} /> : null}
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            Recherche
            <input name="q" defaultValue={f.q ?? ""} placeholder="Nom du produit" className="h-9 w-56 rounded-lg border bg-background px-3 text-sm text-foreground" />
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            Concurrent
            <select name="competitor" defaultValue={f.competitor ?? ""} className="h-9 rounded-lg border bg-background px-2 text-sm text-foreground">
              <option value="">Tous les concurrents</option>
              {competitors.map((m) => (
                <option key={m.slug} value={m.slug}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            Tri
            <select name="sort" defaultValue={f.sort} className="h-9 rounded-lg border bg-background px-2 text-sm text-foreground">
              <option value="gap_desc">Écart en DT (décroissant)</option>
              <option value="gap_pct_desc">Écart en % (décroissant)</option>
              <option value="gap_asc">VeraPara le plus en avance</option>
              <option value="competitors">Nombre de concurrents</option>
              <option value="name">Nom</option>
            </select>
          </label>
          <Button type="submit" size="sm" className="h-9">
            Filtrer
          </Button>
          <Button asChild variant="outline" size="sm" className="ms-auto h-9">
            <a href={`/api/admin/export${qs(sp, { kind: "comparison" })}`}>
              <Download className="size-4" aria-hidden /> CSV ({formatNumber(data.total)})
            </a>
          </Button>
        </form>
        <p className="text-xs text-muted-foreground">
          Règle de suggestion : {formatPercent(rules.undercutPercent)} sous le concurrent le moins cher, arrondi à {formatTnd(rules.roundingMillimes)} inférieur ; marge
          signalée quand VeraPara est plus de {formatPercent(rules.raiseGapPercent)} moins cher. <Link href="/admin/parametres" className="text-primary hover:underline">Modifier</Link>
        </p>
      </div>

      {data.items.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[60rem] text-sm">
            <thead className="bg-secondary/50 text-xs text-muted-foreground">
              <tr>
                <th className="px-4 py-2 text-start font-medium">Produit</th>
                <th className="px-2 py-2 text-end font-medium">VeraPara</th>
                <th className="px-2 py-2 text-end font-medium">Min. concurrent</th>
                <th className="px-2 py-2 text-end font-medium">Écart</th>
                <th className="px-2 py-2 text-start font-medium">Position</th>
                <th className="px-2 py-2 text-end font-medium">Prix suggéré</th>
                <th className="px-4 py-2 text-end font-medium">Liens</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((i) => {
                const a = ACTION[i.suggestion.action];
                const ownUrl = parseSafeHttpUrl(i.own_url)?.toString();
                const compUrl = i.cheapest_url ? parseSafeHttpUrl(i.cheapest_url)?.toString() : null;
                return (
                  <tr key={i.product_id} className="border-t align-top">
                    <td className="max-w-[22rem] px-4 py-2.5">
                      <Link href={`/produit/${i.slug}`} className="line-clamp-2 font-medium hover:text-primary" title={i.name}>
                        {i.name}
                      </Link>
                      <span className="text-xs text-muted-foreground">
                        {i.brand_name ?? "Marque inconnue"} · vérifié {relativeTime(i.own_checked_at, now)}
                        {!i.own_available ? <span className="text-destructive"> · rupture chez VeraPara</span> : null}
                      </span>
                    </td>
                    <td className="px-2 py-2.5 text-end font-medium tabular whitespace-nowrap">{formatTnd(i.own_price)}</td>
                    <td className="px-2 py-2.5 text-end tabular whitespace-nowrap">
                      {formatTnd(i.market_min)}
                      {i.cheapest_merchant ? (
                        <span className="block text-xs text-muted-foreground">
                          {i.cheapest_merchant}
                          {i.competitor_count > 1 ? ` · ${i.competitor_count} conc.` : ""}
                        </span>
                      ) : null}
                    </td>
                    <td className={cn("px-2 py-2.5 text-end tabular whitespace-nowrap", (i.suggestion.diffMillimes ?? 0) > 0 ? "text-destructive" : (i.suggestion.diffMillimes ?? 0) < 0 ? "text-primary" : "")}>
                      {i.suggestion.diffMillimes !== null ? formatTndDiff(i.suggestion.diffMillimes) : "—"}
                      {i.suggestion.diffPercent !== null ? <span className="block text-xs">{formatPercentDiff(i.suggestion.diffPercent)}</span> : null}
                    </td>
                    <td className="px-2 py-2.5">
                      <PositionBadge position={i.suggestion.position} />
                    </td>
                    <td className="px-2 py-2.5 text-end whitespace-nowrap">
                      <span className="font-semibold tabular">{i.suggestion.action === "none" ? "—" : formatTnd(i.suggestion.suggestedMillimes)}</span>
                      <span className={cn("block text-xs", a.cls)}>{a.label}</span>
                    </td>
                    <td className="px-4 py-2.5 text-end whitespace-nowrap">
                      {ownUrl ? (
                        <a href={ownUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 text-xs text-primary hover:underline">
                          VeraPara <ExternalLink className="size-3" aria-hidden />
                        </a>
                      ) : null}
                      {compUrl ? (
                        <a href={compUrl} target="_blank" rel="nofollow noopener noreferrer" className="ms-2 inline-flex items-center gap-0.5 text-xs text-muted-foreground hover:underline">
                          Concurrent <ExternalLink className="size-3" aria-hidden />
                        </a>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty>Aucun produit ne correspond à ces filtres.</Empty>
      )}
      <LinkPager page={data.page} pageCount={data.pageCount} basePath="/admin/prix" sp={sp} />
    </Panel>
  );
}
