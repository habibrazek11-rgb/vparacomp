import { AlertTriangle, Download, ExternalLink, Gift, PackagePlus, RefreshCw, Store, Tags, Truck } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ActionButton, MoveOfferForm } from "@/components/admin/action-button";
import { AdminPageHeader, Empty, KpiSkeleton, KpiTile, LinkPager, Panel, StatusBadge, TableSkeleton } from "@/components/admin/ui";
import { SupplierSettingsForm } from "@/components/admin/supplier-settings-form";
import { DatabaseUnavailable } from "@/components/common/states";
import { Button } from "@/components/ui/button";
import {
  approveSupplierMatchAction,
  assignSupplierItemAction,
  rejectSupplierMatchAction,
  requestSupplierSyncAction,
} from "@/lib/actions/suppliers";
import { hasRole, requireRole } from "@/lib/auth/session";
import { formatDuration, formatNumber, relativeTime } from "@/lib/format";
import { formatPercent, formatTnd } from "@/lib/money";
import { getSettingsMap } from "@/lib/queries/admin";
import { load } from "@/lib/queries/safe";
import {
  getSupplierComparison,
  getSupplierKpis,
  listSuppliers,
  parseSupplierFilters,
  type SupplierFilters,
  type SupplierItemView,
} from "@/lib/queries/suppliers";
import { requestTime } from "@/lib/request-time";
import { parseSafeHttpUrl } from "@/lib/security/url";
import { SUPPLIER_ADAPTERS } from "@/lib/suppliers/registry";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Fournisseurs" };

type SP = Promise<Record<string, string | string[] | undefined>>;

const VIEWS: { key: SupplierFilters["view"]; label: string }[] = [
  { key: "all", label: "Tous les articles" },
  { key: "sold", label: "Vendus par VeraPara" },
  { key: "opportunities", label: "Opportunités" },
  { key: "alerts", label: "Alertes coût" },
  { key: "promo", label: "Promotions N+M" },
  { key: "review", label: "À vérifier" },
  { key: "unmatched", label: "Sans équivalent" },
];

const ACTION = {
  lower: { label: "Baisser", cls: "text-destructive" },
  raise: { label: "Augmenter", cls: "text-primary" },
  keep: { label: "Conserver", cls: "text-muted-foreground" },
  list: { label: "À référencer", cls: "text-primary" },
  none: { label: "—", cls: "text-muted-foreground" },
};

export default function SuppliersPage({ searchParams }: PageProps<"/admin/fournisseurs">) {
  return (
    <>
      <AdminPageHeader
        title="Fournisseurs : prix d’achat vs prix de vente"
        description="Prix pharmacien de vos grossistes (compte VeraPara), promotions N+M comprises, comparés au prix VeraPara et au prix le plus bas du marché. Données privées : jamais affichées sur le site public."
      />
      <div className="space-y-6">
        <Suspense fallback={<KpiSkeleton count={4} />}>
          <SupplierStatus />
        </Suspense>
        <Suspense fallback={<KpiSkeleton count={8} />}>
          <Kpis searchParams={searchParams} />
        </Suspense>
        <Suspense fallback={<Panel><TableSkeleton rows={12} /></Panel>}>
          <Comparison searchParams={searchParams} />
        </Suspense>
      </div>
    </>
  );
}

async function SupplierStatus() {
  const user = await requireRole("analyst");
  const r = await load(async () => {
    const [list, s] = await Promise.all([listSuppliers(), getSettingsMap()]);
    return { list, minMargin: Number(s["pricing.min_margin_percent"] ?? 15) };
  });
  if (!r.ok) return <DatabaseUnavailable error={r.error === "unavailable" ? r.message : undefined} />;
  const now = requestTime();
  return (
    <div className="grid gap-4">
      {r.data.list.map((s) => {
        const adapter = SUPPLIER_ADAPTERS[s.adapter_key];
        const configured = adapter?.configured() ?? false;
        const running = s.sync_started_at !== null;
        return (
          <Panel
            key={s.id}
            title={s.name}
            description={adapter?.source}
            actions={
              <ActionButton action={requestSupplierSyncAction.bind(null, s.id)} disabled={!configured || running || s.sync_requested_at !== null}>
                <RefreshCw className="size-4" aria-hidden /> {running ? "Synchronisation en cours…" : s.sync_requested_at ? "Demandée" : "Synchroniser maintenant"}
              </ActionButton>
            }
          >
            <div className="grid gap-4 p-4 lg:grid-cols-[1fr_1.4fr]">
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                <dt className="text-muted-foreground">État</dt>
                <dd>
                  <StatusBadge status={configured ? s.last_sync_status : "error"} />
                </dd>
                <dt className="text-muted-foreground">Dernière synchro</dt>
                <dd>
                  {s.last_sync_at ? relativeTime(s.last_sync_at, now) : "jamais"}
                  {s.last_sync_duration_ms ? <span className="text-xs text-muted-foreground"> · {formatDuration(s.last_sync_duration_ms)}</span> : null}
                </dd>
                <dt className="text-muted-foreground">Articles actifs</dt>
                <dd className="tabular">{formatNumber(s.item_count)}</dd>
                <dt className="text-muted-foreground">Compte</dt>
                <dd>{configured ? "configuré (variables d’environnement)" : <span className="text-destructive">{adapter?.configHint}</span>}</dd>
                {s.last_sync_message ? (
                  <>
                    <dt className="text-muted-foreground">Résultat</dt>
                    <dd className="text-xs">{s.last_sync_message}</dd>
                  </>
                ) : null}
              </dl>
              <SupplierSettingsForm
                supplierId={s.id}
                isActive={s.is_active}
                syncFrequencyMinutes={s.sync_frequency_minutes}
                minMargin={r.data.minMargin}
                canEdit={hasRole(user, "admin")}
              />
            </div>
          </Panel>
        );
      })}
    </div>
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

async function Kpis({ searchParams }: { searchParams: SP }) {
  await requireRole("analyst");
  const sp = await searchParams;
  const f = parseSupplierFilters(sp);
  const r = await load(() => getSupplierKpis(f.supplier));
  if (!r.ok) return null;
  const k = r.data;
  const href = (view: string) => `/admin/fournisseurs${qs(sp, { view })}`;
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <KpiTile label="Articles fournisseur" value={formatNumber(k.items)} hint={`${formatNumber(k.in_stock)} disponibles`} icon={Truck} href={href("all")} />
      <KpiTile label="Rapprochés d’un produit" value={formatNumber(k.matched)} hint={`${formatNumber(k.review)} à vérifier · ${formatNumber(k.unmatched)} sans équivalent`} icon={Store} href={href("review")} tone={k.review ? "warn" : "neutral"} />
      <KpiTile
        label="Vendus par VeraPara"
        value={formatNumber(k.sold)}
        hint={k.avg_margin_pct !== null ? `marge moyenne ${formatPercent(k.avg_margin_pct)}` : "aucun prix VeraPara rapproché"}
        icon={Tags}
        href={href("sold")}
      />
      <KpiTile label="Avec promotion N+M" value={formatNumber(k.promos)} hint="coût réel recalculé avec les unités gratuites" icon={Gift} href={href("promo")} />
      <KpiTile label="Opportunités" value={formatNumber(k.opportunities)} hint="disponibles chez le fournisseur et vendus ailleurs, absents de VeraPara" icon={PackagePlus} href={href("opportunities")} tone="good" />
      <KpiTile
        label="Alertes coût"
        value={formatNumber(k.alerts)}
        hint={`${formatNumber(k.sold_below_cost)} vendus sous le coût · reste : concurrent sous votre coût d’achat`}
        icon={AlertTriangle}
        href={href("alerts")}
        tone={k.alerts ? "bad" : "neutral"}
      />
    </div>
  );
}

async function Comparison({ searchParams }: { searchParams: SP }) {
  await requireRole("analyst");
  const sp = await searchParams;
  const f = parseSupplierFilters(sp);
  const r = await load(() => getSupplierComparison(f));
  if (!r.ok) return <DatabaseUnavailable error={r.error === "unavailable" ? r.message : undefined} />;
  const data = r.data;

  return (
    <Panel>
      <div className="space-y-3 border-b p-4">
        <nav className="flex flex-wrap gap-1" aria-label="Vue">
          {VIEWS.map((t) => (
            <Link
              key={t.key}
              href={`/admin/fournisseurs${qs(sp, { view: t.key })}`}
              aria-current={f.view === t.key ? "page" : undefined}
              className={cn("rounded-lg px-3 py-1.5 text-sm font-medium", f.view === t.key ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-secondary")}
            >
              {t.label}
            </Link>
          ))}
        </nav>
        <form method="get" className="flex flex-wrap items-end gap-2">
          {f.view !== "all" ? <input type="hidden" name="view" value={f.view} /> : null}
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            Recherche
            <input name="q" defaultValue={f.q ?? ""} placeholder="Désignation ou code" className="h-9 w-56 rounded-lg border bg-background px-3 text-sm text-foreground" />
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            Disponibilité
            <select name="stock" defaultValue={f.stock} className="h-9 rounded-lg border bg-background px-2 text-sm text-foreground">
              <option value="all">Toutes</option>
              <option value="in_stock">Disponibles chez le fournisseur</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            Tri
            <select name="sort" defaultValue={f.sort} className="h-9 rounded-lg border bg-background px-2 text-sm text-foreground">
              <option value="name">Désignation</option>
              <option value="margin_asc">Marge VeraPara (la plus faible)</option>
              <option value="margin_desc">Marge VeraPara (la plus forte)</option>
              <option value="market_margin_desc">Marge au prix du marché (DT)</option>
              <option value="promo_desc">Meilleure promotion</option>
              <option value="cost_desc">Coût d’achat (décroissant)</option>
            </select>
          </label>
          <Button type="submit" size="sm" className="h-9">
            Filtrer
          </Button>
          <Button asChild variant="outline" size="sm" className="ms-auto h-9">
            <a href={`/api/admin/export${qs(sp, { kind: "suppliers" })}`}>
              <Download className="size-4" aria-hidden /> CSV ({formatNumber(data.total)})
            </a>
          </Button>
        </form>
        <p className="text-xs text-muted-foreground">
          Coût réel = prix pharmacien TTC × N / (N + M) quand une promotion N+M est proposée. Marge = (prix de vente − coût réel) / prix de vente. Prix suggéré : juste sous le
          concurrent le moins cher, jamais sous coût + {formatPercent(data.minMargin)} de marge.
        </p>
      </div>

      {data.items.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[72rem] text-sm">
            <thead className="bg-secondary/50 text-xs text-muted-foreground">
              <tr>
                <th className="px-4 py-2 text-start font-medium">Article fournisseur</th>
                <th className="px-2 py-2 text-end font-medium">Coût d’achat</th>
                <th className="px-2 py-2 text-end font-medium">VeraPara</th>
                <th className="px-2 py-2 text-end font-medium">Min. marché</th>
                <th className="px-2 py-2 text-end font-medium">Prix suggéré</th>
                <th className="px-4 py-2 text-start font-medium">Produit rapproché</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((i) => (
                <Row key={i.item_id} i={i} />
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty>Aucun article ne correspond à ces filtres.</Empty>
      )}
      <LinkPager page={data.page} pageCount={data.pageCount} basePath="/admin/fournisseurs" sp={sp} />
    </Panel>
  );
}

function Row({ i }: { i: SupplierItemView }) {
  const s = i.suggestion;
  const a = ACTION[s.action];
  const ownUrl = i.own_url ? parseSafeHttpUrl(i.own_url)?.toString() : null;
  const compUrl = i.cheapest_url ? parseSafeHttpUrl(i.cheapest_url)?.toString() : null;
  const competitorBelowCost = i.market_min !== null && i.cost !== null && i.market_min < i.cost;
  return (
    <tr className="border-t align-top">
      <td className="max-w-[22rem] px-4 py-2.5">
        <span className="line-clamp-2 font-medium" title={i.title}>
          {i.title}
        </span>
        <span className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
          {i.code ? <span className="tabular">{i.code}</span> : null}
          <span className={i.availability === "in_stock" ? "text-primary" : "text-destructive"}>
            · {i.availability === "in_stock" ? (i.stock_limited ? "stock limité" : "disponible") : "non disponible"}
          </span>
          {i.promo_buy ? (
            <span className="rounded bg-primary/10 px-1 font-semibold text-primary">
              {i.promo_buy}+{i.promo_free}
            </span>
          ) : null}
        </span>
      </td>
      <td className="px-2 py-2.5 text-end tabular whitespace-nowrap">
        <span className="font-semibold">{formatTnd(i.cost)}</span>
        {i.promo_buy ? <span className="block text-xs text-muted-foreground line-through">{formatTnd(i.price_ttc)}</span> : null}
        <span className="block text-xs text-muted-foreground">
          HT {formatTnd(i.price_ht)}
          {i.vat_percent ? ` · TVA ${i.vat_percent} %` : ""}
        </span>
      </td>
      <td className="px-2 py-2.5 text-end tabular whitespace-nowrap">
        {i.own_price !== null ? (
          <>
            <span className="font-medium">{formatTnd(i.own_price)}</span>
            {s.marginPercent !== null ? (
              <span className={cn("block text-xs", s.belowCost ? "font-semibold text-destructive" : s.marginPercent < 15 ? "text-warning-foreground" : "text-primary")}>
                {s.belowCost ? "sous le coût " : "marge "}
                {formatPercent(s.marginPercent)}
              </span>
            ) : null}
            {i.own_available === false ? <span className="block text-xs text-destructive">rupture VeraPara</span> : null}
          </>
        ) : (
          <span className="text-xs text-muted-foreground">non vendu</span>
        )}
      </td>
      <td className="px-2 py-2.5 text-end tabular whitespace-nowrap">
        {i.market_min !== null ? (
          <>
            <span className={competitorBelowCost ? "font-semibold text-destructive" : ""}>{formatTnd(i.market_min)}</span>
            <span className="block text-xs text-muted-foreground">
              {compUrl ? (
                <a href={compUrl} target="_blank" rel="nofollow noopener noreferrer" className="inline-flex items-center gap-0.5 hover:underline">
                  {i.cheapest_merchant} <ExternalLink className="size-3" aria-hidden />
                </a>
              ) : (
                i.cheapest_merchant
              )}
              {i.competitor_count > 1 ? ` · ${i.competitor_count} conc.` : ""}
            </span>
            {competitorBelowCost ? <span className="block text-xs text-destructive">sous votre coût</span> : null}
          </>
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        )}
      </td>
      <td className="px-2 py-2.5 text-end whitespace-nowrap">
        <span className="font-semibold tabular">{s.suggestedMillimes !== null ? formatTnd(s.suggestedMillimes) : "—"}</span>
        <span className={cn("block text-xs", a.cls)}>{a.label}</span>
        {s.suggestedMarginPercent !== null ? (
          <span className="block text-xs text-muted-foreground">
            marge {formatPercent(s.suggestedMarginPercent)}
            {s.floorApplied ? " (plancher)" : ""}
          </span>
        ) : null}
      </td>
      <td className="max-w-[20rem] px-4 py-2.5">
        <MatchCell i={i} ownUrl={ownUrl} />
      </td>
    </tr>
  );
}

function MatchCell({ i, ownUrl }: { i: SupplierItemView; ownUrl: string | null | undefined }) {
  if (i.product_id && i.slug) {
    return (
      <div className="space-y-1">
        <Link href={`/produit/${i.slug}`} className="line-clamp-2 text-xs font-medium hover:text-primary" title={i.product_name ?? ""}>
          {i.product_name}
        </Link>
        <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
          <span>
            {i.match_status === "manual" ? "validé manuellement" : `auto ${Math.round((i.match_confidence ?? 0) * 100)} %`}
          </span>
          {ownUrl ? (
            <a href={ownUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 text-primary hover:underline">
              VeraPara <ExternalLink className="size-3" aria-hidden />
            </a>
          ) : null}
          <ActionButton action={rejectSupplierMatchAction.bind(null, i.item_id)} variant="ghost" className="h-6 px-1.5 text-[11px]" confirm="Détacher cet article du produit ?">
            Détacher
          </ActionButton>
        </div>
      </div>
    );
  }
  if (i.match_status === "pending_review" && i.candidate_id) {
    return (
      <div className="space-y-1">
        <span className="text-[11px] text-warning-foreground">Proposition ({Math.round((i.match_confidence ?? 0) * 100)} %) :</span>
        <Link href={`/produit/${i.candidate_slug}`} className="line-clamp-2 text-xs font-medium hover:text-primary" title={i.candidate_name ?? ""}>
          {i.candidate_name}
        </Link>
        <div className="flex gap-1">
          <ActionButton action={approveSupplierMatchAction.bind(null, i.item_id)} variant="default" className="h-7 text-xs">
            Valider
          </ActionButton>
          <ActionButton action={rejectSupplierMatchAction.bind(null, i.item_id)} className="h-7 text-xs">
            Refuser
          </ActionButton>
        </div>
      </div>
    );
  }
  return (
    <div className="space-y-1">
      <span className="text-[11px] text-muted-foreground">{i.match_status === "rejected" ? "Marqué sans équivalent" : "Aucun produit équivalent trouvé"}</span>
      <MoveOfferForm action={assignSupplierItemAction.bind(null, i.item_id)} label="Rattacher" />
    </div>
  );
}
