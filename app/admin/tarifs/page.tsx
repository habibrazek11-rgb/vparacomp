import { AlertTriangle, ArrowDown, ArrowUp, Copy, Database, Download, ExternalLink, Gift, History, Link2, RefreshCw, Tags, TrendingDown, TrendingUp } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ActionButton, MoveOfferForm } from "@/components/admin/action-button";
import { BulkApplyButton, PriceApplyForm } from "@/components/admin/price-apply";
import { InlineTermCell } from "@/components/admin/inline-terms";
import { MarginPicker } from "@/components/admin/margin-picker";
import { PurchaseTermsEditor } from "@/components/admin/purchase-terms-editor";
import { AdminPageHeader, Empty, KpiSkeleton, LinkPager, Panel, TableSkeleton } from "@/components/admin/ui";
import { DatabaseUnavailable } from "@/components/common/states";
import { Button } from "@/components/ui/button";
import { revertOwnPriceAction } from "@/lib/actions/pricing";
import { approveSafeSupplierProposalsAction } from "@/lib/actions/suppliers";
import {
  approveSupplierMatchAction,
  linkSupplierCodeAction,
  mergeOwnDuplicateAction,
  rejectOwnDuplicateAction,
  rejectSupplierMatchAction,
  requestSupplierSyncAction,
} from "@/lib/actions/suppliers";
import { hasRole, requireRole } from "@/lib/auth/session";
import { formatNumber, relativeTime } from "@/lib/format";
import { formatPercent, formatPercentDiff, formatTnd, formatTndDiff } from "@/lib/money";
import type { PricingRules } from "@/lib/pricing";
import { getOwnPriceChanges, getPricingBoard, parseBoardFilters, type BoardFilters, type BoardKpis, type BoardRow } from "@/lib/queries/pricing";
import { load } from "@/lib/queries/safe";
import { countSafeSupplierProposals, listSuppliers } from "@/lib/queries/suppliers";
import { requestTime } from "@/lib/request-time";
import { parseSafeHttpUrl } from "@/lib/security/url";
import { cn } from "@/lib/utils";
import { shopConfigured } from "@/lib/verapara/shop";

export const metadata: Metadata = { title: "Tarifs VeraPara" };

type SP = Promise<Record<string, string | string[] | undefined>>;
type View = BoardFilters["view"];

const VIEWS: { key: View; label: string }[] = [
  { key: "all", label: "Tous" },
  { key: "changed", label: "Prix modifiés" },
  { key: "lower", label: "À baisser" },
  { key: "raise", label: "À augmenter" },
  { key: "below_cost", label: "Sous le coût" },
  { key: "promo", label: "Promo d’achat" },
  { key: "negotiated", label: "Négociés" },
  { key: "to_link", label: "Article à lier" },
  { key: "moved", label: "Concurrent a bougé" },
  { key: "no_cost", label: "Sans coût" },
  { key: "duplicate", label: "Doublon à vérifier" },
  { key: "competitors_out", label: "Concurrents en rupture" },
  { key: "no_competitor", label: "Sans concurrent" },
];

export default function TarifsPage({ searchParams }: PageProps<"/admin/tarifs">) {
  return (
    <>
      <AdminPageHeader
        title="Tarifs VeraPara"
        description="Prix d’achat Santé Access et vos conditions négociées, prix de chaque concurrent, et prix de vente proposé. « Appliquer » écrit le prix sur verapara.tn."
        actions={
          <Suspense fallback={null}>
            <SupplierSync />
          </Suspense>
        }
      />
      <div className="space-y-5">
        <Suspense fallback={<KpiSkeleton count={6} />}>
          <Board searchParams={searchParams} />
        </Suspense>
        <Suspense fallback={<Panel title="Journal des modifications"><TableSkeleton rows={5} /></Panel>}>
          <ChangeLog />
        </Suspense>
      </div>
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

/** Supplier catalogue freshness, and a button to queue a new sync (run by the worker). */
async function SupplierSync() {
  await requireRole("analyst");
  const r = await load(() => listSuppliers());
  if (!r.ok || !r.data.length) return null;
  const now = requestTime();
  return (
    <div className="flex items-center gap-3">
      {r.data.map((s) => (
        <div key={s.id} className="flex items-center gap-2 text-xs text-muted-foreground">
          <span>
            {s.name} : {formatNumber(s.item_count)} articles · synchro {s.last_sync_at ? relativeTime(s.last_sync_at, now) : "jamais"}
          </span>
          <ActionButton action={requestSupplierSyncAction.bind(null, s.id)} disabled={s.sync_started_at !== null || s.sync_requested_at !== null} className="h-8">
            <RefreshCw className={cn("size-3.5", s.sync_started_at && "animate-spin")} aria-hidden />
            {s.sync_started_at ? "En cours…" : s.sync_requested_at ? "Demandée" : "Actualiser"}
          </ActionButton>
        </div>
      ))}
    </div>
  );
}

const KPI_TILES: { view: View; label: string; hint: string; icon: typeof Tags; tone: string }[] = [
  { view: "lower", label: "À baisser", hint: "concurrent moins cher", icon: TrendingDown, tone: "text-destructive" },
  { view: "raise", label: "À augmenter", hint: "marge possible", icon: TrendingUp, tone: "text-primary" },
  { view: "below_cost", label: "Sous le coût", hint: "prix ≤ coût net", icon: AlertTriangle, tone: "text-destructive" },
  { view: "promo", label: "Promo d’achat", hint: "N+M en cours", icon: Gift, tone: "text-primary" },
  { view: "to_link", label: "Article à lier", hint: "proposition Santé Access", icon: Link2, tone: "text-warning-foreground" },
  { view: "duplicate", label: "Doublon à vérifier", hint: "même produit chez les concurrents ?", icon: Copy, tone: "text-warning-foreground" },
];

function KpiStrip({ k, view, href }: { k: BoardKpis; view: View; href: (v: View) => string }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-7">
      <Link href={href("all")} className={cn("rounded-xl border bg-card p-3 transition-colors hover:border-primary/40", view === "all" && "border-primary/60 ring-1 ring-primary/20")}>
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Tags className="size-3.5" aria-hidden /> Produits VeraPara
        </span>
        <span className="mt-1 block text-2xl font-semibold tabular">{formatNumber(k.all)}</span>
        <span className="block text-[11px] text-muted-foreground">
          {formatNumber(k.withCost)} avec coût · marge moy. {formatPercent(k.avgMargin)}
        </span>
      </Link>
      {KPI_TILES.map((t) => (
        <Link
          key={t.view}
          href={href(t.view)}
          className={cn("rounded-xl border bg-card p-3 transition-colors hover:border-primary/40", view === t.view && "border-primary/60 ring-1 ring-primary/20")}
        >
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <t.icon className={cn("size-3.5", t.tone)} aria-hidden /> {t.label}
          </span>
          <span className={cn("mt-1 block text-2xl font-semibold tabular", k[t.view] ? t.tone : "text-muted-foreground")}>{formatNumber(k[t.view])}</span>
          <span className="block text-[11px] text-muted-foreground">{t.hint}</span>
        </Link>
      ))}
    </div>
  );
}

async function Board({ searchParams }: { searchParams: SP }) {
  const user = await requireRole("analyst");
  const isAdmin = hasRole(user, "admin");
  const canApply = isAdmin && shopConfigured();
  const sp = await searchParams;
  const f = parseBoardFilters(sp);
  const r = await load(() => getPricingBoard(f));
  if (!r.ok) return <DatabaseUnavailable error={r.error === "unavailable" ? r.message : undefined} />;
  const { kpis: k, items, merchants, rules, minMargin } = r.data;
  const href = (view: View) => `/admin/tarifs${qs(sp, { view })}`;
  // Bulk apply only what is safe without a second look: known purchase cost and a moderate change.
  const bulk = items
    .filter((i) => (f.view === "lower" || f.view === "raise") && i.suggestion.suggestedMillimes !== null && i.deltaMillimes && i.cost !== null && !bigGap(i) && !awaitsDuplicate(i))
    .map((i) => ({ productId: i.product_id, priceMillimes: i.suggestion.suggestedMillimes! }));
  const safeLinks = f.view === "to_link" ? await load(countSafeSupplierProposals) : null;
  const safeCount = safeLinks?.ok ? safeLinks.data : 0;
  const now = requestTime();

  return (
    <>
      {!shopConfigured() ? (
        <p className="flex items-start gap-2 rounded-xl border border-warning/40 bg-warning/10 p-3 text-sm">
          <Database className="mt-0.5 size-4 shrink-0 text-warning-foreground" aria-hidden />
          <span>
            <strong>Lecture seule.</strong> Ajoutez <code>VERAPARA_DATABASE_URL</code> (base de la boutique verapara.tn) pour appliquer les prix.
          </span>
        </p>
      ) : null}

      <KpiStrip k={k} view={f.view} href={href} />

      <section className="overflow-hidden rounded-xl border bg-card shadow-xs">
        {/* Toolbar */}
        <div className="space-y-3 border-b p-3">
          <nav className="flex gap-1 overflow-x-auto scrollbar-none" aria-label="Vue">
            {VIEWS.map((t) => (
              <Link
                key={t.key}
                href={href(t.key)}
                aria-current={f.view === t.key ? "page" : undefined}
                className={cn(
                  "inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-medium",
                  f.view === t.key ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-secondary hover:text-foreground",
                )}
              >
                {t.label}
                <span className={cn("rounded-md px-1 text-[11px] tabular", f.view === t.key ? "bg-primary-foreground/20" : "bg-secondary")}>{formatNumber(k[t.key])}</span>
              </Link>
            ))}
          </nav>
          <form method="get" className="flex flex-wrap items-center gap-2">
            {f.view !== "all" ? <input type="hidden" name="view" value={f.view} /> : null}
            <input
              name="q"
              defaultValue={f.q ?? ""}
              placeholder="Rechercher un produit, une marque, un code Santé Access…"
              aria-label="Recherche"
              className="h-9 w-full rounded-lg border bg-background px-3 text-sm sm:w-80"
            />
            <select name="sort" defaultValue={f.sort} aria-label="Tri" className="h-9 rounded-lg border bg-background px-2 text-sm">
              <option value="impact">Tri : plus gros changement proposé</option>
              <option value="margin_asc">Tri : marge actuelle la plus faible</option>
              <option value="gap_desc">Tri : plus cher que le marché</option>
              <option value="name">Tri : nom</option>
            </select>
            <select name="days" defaultValue={String(f.days)} aria-label="Période des mouvements concurrents" className="h-9 rounded-lg border bg-background px-2 text-sm">
              <option value="1">Mouvements : 24 h</option>
              <option value="7">Mouvements : 7 jours</option>
              <option value="14">Mouvements : 14 jours</option>
              <option value="30">Mouvements : 30 jours</option>
            </select>
            <Button type="submit" size="sm" variant="secondary" className="h-9">
              Filtrer
            </Button>
            <span className="ms-auto flex items-center gap-2">
              <span className="text-xs text-muted-foreground tabular">{formatNumber(r.data.total)} produit(s)</span>
              {safeCount ? (
                <ActionButton
                  action={approveSafeSupplierProposalsAction}
                  variant="default"
                  className="h-9"
                  title="Même marque, score ≥ 80 %, aucun doute, une seule proposition pour le produit"
                  confirm={`Lier ${safeCount} article(s) Santé Access à leur produit ? Seules les propositions sans aucun doute (même marque, score ≥ 80 %) sont validées ; les autres restent à vérifier.`}
                >
                  <Link2 className="size-4" aria-hidden /> Valider {safeCount} proposition(s) sûre(s)
                </ActionButton>
              ) : null}
              {canApply && bulk.length ? <BulkApplyButton items={bulk} label={`Appliquer ${bulk.length} prix sûrs`} /> : null}
              <Button asChild variant="outline" size="sm" className="h-9">
                <a href={`/api/admin/export${qs(sp, { kind: "tarifs" })}`}>
                  <Download className="size-4" aria-hidden /> Excel (CSV)
                </a>
              </Button>
            </span>
          </form>
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            <strong className="font-medium text-foreground">Coût net</strong> = prix d’achat TTC × (1 − remise) × N / (N + M).{" "}
            <strong className="font-medium text-foreground">Prix proposé</strong> = {formatPercent(rules.undercutPercent)} sous le concurrent le moins cher en stock, arrondi à{" "}
            {formatTnd(rules.roundingMillimes)}, jamais sous la marge cible : celle du produit, sinon de sa gamme, sinon de sa marque, sinon {formatPercent(minMargin)} par défaut (réglable dans « Gammes et remises »). Les valeurs{" "}
            <Negotiated /> remplacent celles de Santé Access ; « Négocier » pour les changer.
          </p>
        </div>

        {/* Price matrix */}
        {items.length ? (
          <div className="max-h-[calc(100dvh-13rem)] overflow-auto">
            <table className="w-full border-separate border-spacing-0 text-[13px]">
              <thead className="sticky top-0 z-20 text-[11px] text-muted-foreground">
                <tr className="bg-secondary">
                  <th rowSpan={2} className="sticky left-0 z-30 min-w-[15rem] border-b bg-secondary px-3 py-2 text-start font-medium">
                    Produit
                  </th>
                  <Group span={4}>Achat (Santé Access ou négocié)</Group>
                  <Group span={3}>VeraPara</Group>
                  <Group span={merchants.length + 1}>Concurrents</Group>
                  <Group span={3}>Proposition</Group>
                </tr>
                <tr className="bg-secondary/70">
                  <Th>Prix TTC</Th>
                  <Th>Remise</Th>
                  <Th>Promo</Th>
                  <Th className="border-e">Coût net</Th>
                  <Th>Prix</Th>
                  <Th>Marge</Th>
                  <Th className="border-e">Modifié</Th>
                  {merchants.map((m) => (
                    <Th key={m.slug} className="max-w-[5.5rem] whitespace-normal leading-tight">
                      {m.name}
                    </Th>
                  ))}
                  <Th className="border-e">Min. marché</Th>
                  <Th>Prix proposé</Th>
                  <Th>Marge</Th>
                  <Th>{canApply ? "Appliquer" : ""}</Th>
                </tr>
              </thead>
              <tbody>
                {items.map((i) => (
                  <Row key={i.product_id} i={i} merchants={merchants} canApply={canApply} isAdmin={isAdmin} rules={rules} minMargin={minMargin} now={now} />
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty>Aucun produit ne correspond à ces filtres.</Empty>
        )}
        <LinkPager page={r.data.page} pageCount={r.data.pageCount} basePath="/admin/tarifs" sp={sp} />
      </section>
    </>
  );
}

function Group({ span, children }: { span: number; children: React.ReactNode }) {
  return (
    <th colSpan={span} className="border-s border-b px-2 py-1.5 text-center text-[11px] font-semibold tracking-wide text-foreground/80 uppercase">
      {children}
    </th>
  );
}

function Th({ children, className }: { children?: React.ReactNode; className?: string }) {
  return <th className={cn("border-b px-1.5 py-1.5 text-end font-medium whitespace-nowrap", className)}>{children}</th>;
}

function Td({ children, className, title }: { children?: React.ReactNode; className?: string; title?: string }) {
  return (
    <td className={cn("border-b px-1.5 py-2 text-end align-top tabular whitespace-nowrap", className)} title={title}>
      {children}
    </td>
  );
}

/** Purchase-term cell: editable in place for admins, plain text otherwise. */
function Editable({ i, isAdmin, field, placeholder, children }: { i: BoardRow; isAdmin: boolean; field: "ttc" | "discount" | "promo"; placeholder?: string; children: React.ReactNode }) {
  if (!isAdmin) return <>{children}</>;
  return (
    <InlineTermCell
      key={i.terms_updated_at ?? "none"}
      productId={i.product_id}
      field={field}
      placeholder={placeholder}
      terms={{ ttc: i.terms_ttc, discount: i.terms_discount, promoBuy: i.terms_promo_buy, promoFree: i.terms_promo_free, minMargin: i.terms_min_margin, note: i.terms_note }}
    >
      {children}
    </InlineTermCell>
  );
}

/** The value comes from the conditions of the product's range (or of its whole brand). */
function LineTag({ i }: { i: BoardRow }) {
  const label = i.line_terms_line_id !== null ? (i.product_line_name ?? "gamme") : "marque";
  const until = i.line_ends_on ? ` jusqu’au ${i.line_ends_on.split("-").reverse().join("/")}` : "";
  return (
    <Link
      href={`/admin/gammes${i.brand_slug ? `?marque=${encodeURIComponent(i.brand_slug)}` : ""}`}
      className="ms-1 inline-block max-w-[6rem] truncate rounded bg-primary/15 px-1 py-px align-bottom text-[10px] font-semibold text-primary hover:underline"
      title={`Conditions ${i.line_terms_line_id !== null ? `de la gamme ${i.product_line_name ?? ""}` : "de toute la marque"}${until}${i.line_depot ? ` · ${i.line_depot}` : ""}`}
    >
      {label}
    </Link>
  );
}

function Negotiated() {
  return <span className="ms-1 rounded bg-warning/20 px-1 py-px text-[10px] font-semibold text-warning-foreground">négocié</span>;
}

/** A proposed change above 30 % usually means a wrong match (other size, pack…) rather than a real price gap. */
const BIG_GAP = 0.3;
function bigGap(i: BoardRow) {
  return i.deltaMillimes !== null && Math.abs(i.deltaMillimes) / i.own_price > BIG_GAP;
}

/** No competitor price yet but a "same product?" proposal pending: resolve it before pricing. */
function awaitsDuplicate(i: BoardRow) {
  return i.market_min === null && (i.duplicates?.length ?? 0) > 0;
}

function rowAccent(i: BoardRow) {
  if (i.suggestion.belowCost) return "before:bg-destructive";
  if (i.suggestion.action === "lower" && i.deltaMillimes) return "before:bg-orange-400";
  if (i.suggestion.action === "raise" && i.deltaMillimes) return "before:bg-primary";
  return "before:bg-transparent";
}

function Row({
  i,
  merchants,
  canApply,
  isAdmin,
  rules,
  minMargin,
  now,
}: {
  i: BoardRow;
  merchants: { slug: string; name: string }[];
  canApply: boolean;
  isAdmin: boolean;
  rules: PricingRules;
  minMargin: number;
  now: number;
}) {
  const s = i.suggestion;
  const ownUrl = parseSafeHttpUrl(i.own_url)?.toString();
  const linked = i.supplier_item_id !== null;
  const hasPromo = (i.promo_buy ?? 0) > 0 && (i.promo_free ?? 0) > 0;
  const byMerchant = new Map<string, NonNullable<BoardRow["competitors"]>[number]>();
  for (const c of i.competitors ?? []) {
    const prev = byMerchant.get(c.slug);
    // Keep the best offer per store: in stock first, then cheapest.
    if (!prev || (c.available && !prev.available) || (c.available === prev.available && c.price < prev.price)) byMerchant.set(c.slug, c);
  }
  const gapPct = i.market_min ? Math.round(((i.own_price - i.market_min) / i.market_min) * 1000) / 10 : null;

  return (
    <tr className="group/row hover:bg-secondary/40">
      {/* Product */}
      <td
        className={cn(
          "sticky left-0 z-10 max-w-[17rem] min-w-[15rem] border-b bg-card px-3 py-2 align-top group-hover/row:bg-secondary",
          "before:absolute before:inset-y-1 before:left-0 before:w-[3px] before:rounded-full",
          rowAccent(i),
        )}
      >
        <Link href={`/produit/${i.slug}`} className="line-clamp-2 font-medium leading-snug hover:text-primary" title={i.name}>
          {i.name}
        </Link>
        <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-muted-foreground">
          {i.brand ? <span className="font-medium">{i.brand}</span> : null}
          {i.product_line_name ? (
            <Link href={`/admin/gammes${i.brand_slug ? `?marque=${encodeURIComponent(i.brand_slug)}` : ""}`} className="hover:text-primary hover:underline" title="Gamme">
              {i.product_line_name}
            </Link>
          ) : null}
          {ownUrl ? (
            <a href={ownUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 text-primary hover:underline">
              verapara.tn <ExternalLink className="size-3" aria-hidden />
            </a>
          ) : null}
          {!i.own_available ? <span className="text-destructive">rupture</span> : null}
        </span>
        {i.duplicates?.length ? <DuplicateBox i={i} /> : null}
        {linked ? (
          <span className={cn("mt-0.5 block truncate text-[11px]", i.supplier_availability === "in_stock" ? "text-muted-foreground" : "text-destructive")} title={i.supplier_title ?? ""}>
            SA {i.supplier_code} · {i.supplier_availability === "in_stock" ? (i.supplier_stock_limited ? "stock limité" : "disponible") : "indisponible chez Santé Access"}
          </span>
        ) : null}
      </td>

      {/* Purchase */}
      {linked || i.terms_ttc !== null ? (
        <>
          <Td title={i.supplier_ht !== null ? `HT ${formatTnd(i.supplier_ht)} · TVA ${i.supplier_vat ?? "?"} %` : undefined}>
            <Editable i={i} isAdmin={isAdmin} field="ttc" placeholder={i.supplier_ttc !== null ? formatTnd(i.supplier_ttc, { withUnit: false }) : undefined}>
              {formatTnd(i.cost_ttc, { withUnit: false })}
            </Editable>
            {i.terms_ttc !== null ? (
              <span className="block">
                <Negotiated />
                {i.supplier_ttc !== null ? <span className="ms-1 text-[11px] text-muted-foreground line-through">{formatTnd(i.supplier_ttc, { withUnit: false })}</span> : null}
              </span>
            ) : i.supplier_ht !== null ? (
              <span className="block text-[11px] text-muted-foreground">HT {formatTnd(i.supplier_ht, { withUnit: false })}</span>
            ) : null}
          </Td>
          <Td>
            <Editable i={i} isAdmin={isAdmin} field="discount" placeholder="0">
              {i.discount > 0 ? formatPercent(i.discount) : <span className="text-muted-foreground">—</span>}
            </Editable>
            {i.terms_discount !== null ? (
              <span className="block">
                <Negotiated />
              </span>
            ) : i.line_discount !== null ? (
              <span className="block">
                <LineTag i={i} />
              </span>
            ) : null}
          </Td>
          <Td>
            <Editable i={i} isAdmin={isAdmin} field="promo">
              {hasPromo ? (
                <span className="rounded-md bg-amber-100 px-1.5 py-0.5 text-[12px] font-semibold text-amber-900 dark:bg-amber-500/20 dark:text-amber-200">
                  {i.promo_buy}+{i.promo_free}
                </span>
              ) : (
                <span className="text-muted-foreground">—</span>
              )}
            </Editable>
            {i.terms_promo_buy !== null ? (
              <span className="block">
                <Negotiated />
                {i.supplier_promo_free ? (
                  <span className="ms-1 text-[11px] text-muted-foreground line-through">
                    {i.supplier_promo_buy}+{i.supplier_promo_free}
                  </span>
                ) : null}
              </span>
            ) : i.line_promo_buy !== null || i.line_promo_free !== null ? (
              <span className="block">
                <LineTag i={i} />
              </span>
            ) : null}
          </Td>
          <Td className="border-e" title={i.terms_note ?? undefined}>
            <span className="font-semibold">{formatTnd(i.cost, { withUnit: false })}</span>
            {i.terms_min_margin !== null ? <span className="block text-[11px] text-muted-foreground">marge min. {formatPercent(i.terms_min_margin)}</span> : null}
            {isAdmin ? (
              <span className="block">
                <TermsButton i={i} rules={rules} minMargin={minMargin} />
              </span>
            ) : null}
          </Td>
        </>
      ) : (
        <td colSpan={4} className="border-e border-b px-2 py-2 align-top">
          <LinkCell i={i} isAdmin={isAdmin} rules={rules} minMargin={minMargin} />
        </td>
      )}

      {/* VeraPara */}
      <Td>
        <span className="font-semibold">{formatTnd(i.own_price, { withUnit: false })}</span>
        {gapPct !== null ? (
          <span className={cn("block text-[11px]", gapPct > 0 ? "text-destructive" : "text-primary")}>{formatPercentDiff(gapPct)} vs min.</span>
        ) : null}
      </Td>
      <Td>
        {s.marginPercent !== null ? (
          <span className={cn("font-medium", s.belowCost ? "text-destructive" : s.marginPercent < i.target_margin ? "text-warning-foreground" : "text-foreground")}>
            {formatPercent(s.marginPercent)}
          </span>
        ) : (
          <span className="text-muted-foreground">—</span>
        )}
        {s.marginMillimes !== null ? <span className="block text-[11px] text-muted-foreground">{formatTndDiff(s.marginMillimes)}</span> : null}
      </Td>
      <Td className="border-e">
        <ChangeCell i={i} canApply={canApply} now={now} />
      </Td>

      {/* Competitors: one column per store */}
      {merchants.map((m) => {
        const c = byMerchant.get(m.slug);
        if (!c) return <Td key={m.slug} className="text-muted-foreground/50">·</Td>;
        const url = parseSafeHttpUrl(c.url)?.toString();
        const cheapest = c.available && c.price === i.market_min;
        const below = c.available && c.price < i.own_price;
        return (
          <Td key={m.slug} className={cn(cheapest && "bg-primary/8")}>
            <a
              href={url}
              target="_blank"
              rel="nofollow noopener noreferrer"
              title={`${m.name}${c.available ? "" : " · rupture"}`}
              className={cn("hover:underline", !c.available && "text-muted-foreground line-through", cheapest && "font-semibold", below && !cheapest && "text-destructive")}
            >
              {formatTnd(c.price, { withUnit: false })}
            </a>
          </Td>
        );
      })}
      <Td className="border-e">
        {i.market_min !== null ? <span className="font-semibold">{formatTnd(i.market_min, { withUnit: false })}</span> : <span className="text-muted-foreground">—</span>}
        {i.move_at ? (
          <span className={cn("flex items-center justify-end gap-0.5 text-[11px]", (i.move_new ?? 0) < (i.move_old ?? 0) ? "text-destructive" : "text-primary")} title={`${i.move_merchant} ${formatTnd(i.move_old)} → ${formatTnd(i.move_new)}`}>
            {(i.move_new ?? 0) < (i.move_old ?? 0) ? <ArrowDown className="size-3" aria-hidden /> : <ArrowUp className="size-3" aria-hidden />}
            {i.move_merchant}
          </span>
        ) : null}
      </Td>

      {/* Proposal */}
      <Td>
        <span className="font-semibold">{formatTnd(s.suggestedMillimes, { withUnit: false })}</span>
        {i.deltaMillimes ? (
          <span
            className={cn(
              "mt-0.5 block w-fit ms-auto rounded px-1 text-[11px] font-medium",
              i.deltaMillimes < 0 ? "bg-destructive/10 text-destructive" : "bg-primary/10 text-primary",
            )}
          >
            {formatTndDiff(i.deltaMillimes)}
          </span>
        ) : (
          <span className="block text-[11px] text-muted-foreground">conserver</span>
        )}
      </Td>
      <Td>
        {s.suggestedMarginPercent !== null ? formatPercent(s.suggestedMarginPercent) : <span className="text-muted-foreground">—</span>}
        {s.floorApplied ? <span className="block text-[11px] text-muted-foreground">plancher</span> : null}
        {i.cost !== null ? (
          <span className="mt-0.5 block">
            {isAdmin ? (
              <MarginPicker compact scope={{ kind: "product", id: i.product_id }} value={i.terms_min_margin} effective={i.target_margin} source={i.margin_source} />
            ) : (
              <span className="text-[11px] text-muted-foreground">cible {formatPercent(i.target_margin)}</span>
            )}
          </span>
        ) : null}
        {i.cost === null && i.deltaMillimes ? <span className="block text-[11px] text-warning-foreground">sans coût</span> : null}
        {bigGap(i) ? (
          <span className="block text-[11px] font-medium text-warning-foreground" title="Écart supérieur à 30 % : vérifiez que les produits comparés sont identiques">
            écart &gt; 30 %
          </span>
        ) : null}
      </Td>
      <Td className="text-start">
        {canApply && awaitsDuplicate(i) ? (
          <span className="block max-w-[8rem] text-[11px] leading-snug whitespace-normal text-warning-foreground">
            Vérifiez d’abord le doublon : les prix des concurrents ne sont pas encore pris en compte.
          </span>
        ) : canApply ? (
          <PriceApplyForm
            key={`${i.own_price}-${s.suggestedMillimes}`}
            productId={i.product_id}
            name={i.name}
            currentMillimes={i.own_price}
            suggestedMillimes={s.suggestedMillimes}
            costMillimes={i.cost}
            targetMargin={i.target_margin}
            roundingMillimes={rules.roundingMillimes}
          />
        ) : null}
      </Td>
    </tr>
  );
}

function TermsButton({ i, rules, minMargin }: { i: BoardRow; rules: PricingRules; minMargin: number }) {
  return (
    <PurchaseTermsEditor
      key={i.terms_updated_at ?? "none"}
      productId={i.product_id}
      name={i.name}
      ownPrice={i.own_price}
      marketMin={i.market_min}
      rules={rules}
      defaultMinMargin={i.line_margin ?? i.brand_margin ?? minMargin}
      supplier={{
        ttc: i.supplier_ttc,
        // Base values without the product's own terms: the range's conditions when there are, else Santé Access.
        discount: i.line_discount,
        promoBuy: i.line_promo_buy !== null || i.line_promo_free !== null ? i.line_promo_buy : i.supplier_promo_buy,
        promoFree: i.line_promo_buy !== null || i.line_promo_free !== null ? i.line_promo_free : i.supplier_promo_free,
        code: i.supplier_code,
      }}
      terms={{ ttc: i.terms_ttc, discount: i.terms_discount, promoBuy: i.terms_promo_buy, promoFree: i.terms_promo_free, minMargin: i.terms_min_margin, note: i.terms_note }}
    />
  );
}

/**
 * Last price written from vparacomp: the price set, when, the price before the
 * first change, and an undo for the latest change. Warns when the shop price no
 * longer matches (changed directly in the shop since).
 */
function ChangeCell({ i, canApply, now }: { i: BoardRow; canApply: boolean; now: number }) {
  if (i.last_change_id === null || i.last_change_price === null || i.last_change_at === null) {
    return <span className="text-muted-foreground/50">·</span>;
  }
  const reverted = i.last_change_status === "reverted";
  const drifted = !reverted && i.last_change_price !== i.own_price;
  return (
    <span className="flex flex-col items-end gap-0.5 text-[11px] leading-tight">
      <span className="inline-flex items-center gap-1 text-[13px] font-semibold text-primary" title="Prix appliqué depuis vparacomp">
        <History className="size-3" aria-hidden />
        {formatTnd(i.last_change_price, { withUnit: false })}
      </span>
      <span className="text-muted-foreground">
        {relativeTime(i.last_change_at, now)}
        {reverted ? " · annulé" : ""}
      </span>
      {i.first_change_old !== null ? (
        <span className="text-muted-foreground" title={i.change_count > 1 ? `${i.change_count} modifications depuis vparacomp` : undefined}>
          avant : {formatTnd(i.first_change_old, { withUnit: false })}
          {i.change_count > 1 ? ` · ${i.change_count}×` : ""}
        </span>
      ) : null}
      {drifted ? (
        <span className="max-w-[7rem] whitespace-normal text-end font-medium text-warning-foreground" title="Le prix sur verapara.tn n’est plus celui appliqué depuis vparacomp">
          changé dans la boutique depuis
        </span>
      ) : null}
      {canApply && !reverted && !drifted && i.last_change_old !== null ? (
        <ActionButton
          action={revertOwnPriceAction.bind(null, i.last_change_id)}
          variant="ghost"
          className="h-6 px-1.5 text-[11px]"
          confirm={`Remettre ${formatTnd(i.last_change_old)} sur verapara.tn pour « ${i.name} » ?`}
        >
          Annuler
        </ActionButton>
      ) : null}
    </span>
  );
}

/**
 * The competitors sell a product that may be this one listed under another name.
 * Merging attaches their prices to the VeraPara product; "Différent" is remembered.
 */
function DuplicateBox({ i }: { i: BoardRow }) {
  const list = i.duplicates ?? [];
  return (
    <div className="mt-1 space-y-1">
      {list.slice(0, 2).map((d) => (
        <div key={d.id} className="rounded-md border border-dashed border-warning/60 bg-warning/5 px-1.5 py-1 text-[11px]">
          <span className="block leading-snug" title={d.reasons.join(" · ")}>
            <span className="font-semibold text-warning-foreground">Même produit ? {Math.round(d.score * 100)} %</span>{" "}
            <Link href={`/produit/${d.slug}`} target="_blank" className="hover:text-primary hover:underline">
              {d.name}
            </Link>
          </span>
          <span className="mt-0.5 flex items-center gap-1">
            <span className="min-w-0 flex-1 leading-tight text-muted-foreground" title={d.reasons.join(" · ")}>
              {d.in_stock} site(s) en stock{d.min !== null ? ` · min. ${formatTnd(d.min, { withUnit: false })}` : ""}
              {d.reasons.some((r) => r.startsWith("variante")) ? <span className="text-destructive"> · {d.reasons.find((r) => r.startsWith("variante"))}</span> : null}
            </span>
            <ActionButton
              action={mergeOwnDuplicateAction.bind(null, d.id)}
              variant="default"
              className="h-6 px-2 text-[11px]"
              confirm={`Fusionner « ${d.name} » avec « ${i.name} » ? Les prix des concurrents seront comparés à ce produit VeraPara.`}
            >
              Fusionner
            </ActionButton>
            <ActionButton action={rejectOwnDuplicateAction.bind(null, d.id)} variant="ghost" className="h-6 px-1.5 text-[11px]" title="Ce n’est pas le même produit">
              Différent
            </ActionButton>
          </span>
        </div>
      ))}
      {list.length > 2 ? <span className="block text-[11px] text-muted-foreground">+{list.length - 2} autre(s) proposition(s)</span> : null}
    </div>
  );
}

/** What the matcher was unsure about for a proposed article (other size on one side, a word missing…). */
function candDoubts(i: BoardRow): string[] {
  return (i.cand_reasons ?? []).filter((r) => typeof r === "string" && !/^(même|mots de l’article)/.test(r)).slice(0, 3);
}

/** No Santé Access article linked: validate the proposal, link by code, or enter a negotiated price. */
function LinkCell({ i, isAdmin, rules, minMargin }: { i: BoardRow; isAdmin: boolean; rules: PricingRules; minMargin: number }) {
  return (
    <div className="flex max-w-[19rem] flex-col gap-1 text-start text-xs">
      {i.cand_item_id ? (
        <div className="flex items-center gap-1.5 rounded-md border border-dashed border-warning/60 bg-warning/5 py-0.5 ps-2 pe-0.5">
          <span className="min-w-0 flex-1 truncate" title={`Proposition Santé Access : ${i.cand_code} · ${i.cand_title} · TTC ${formatTnd(i.cand_ttc)}`}>
            <span className="font-semibold text-warning-foreground">{Math.round((i.cand_conf ?? 0) * 100)} %</span> {i.cand_code} · {i.cand_title}
          </span>
          <span className="tabular">{formatTnd(i.cand_ttc, { withUnit: false })}</span>
          {i.cand_free ? (
            <span className="rounded bg-amber-100 px-1 font-semibold text-amber-900 dark:bg-amber-500/20 dark:text-amber-200">
              {i.cand_buy}+{i.cand_free}
            </span>
          ) : null}
          <ActionButton action={approveSupplierMatchAction.bind(null, i.cand_item_id)} variant="default" className="h-6 px-2 text-[11px]" title="Lier cet article Santé Access au produit">
            Valider
          </ActionButton>
          <ActionButton action={rejectSupplierMatchAction.bind(null, i.cand_item_id)} variant="ghost" className="h-6 px-1.5 text-[11px]" title="Ce n’est pas le même produit">
            Refuser
          </ActionButton>
        </div>
      ) : null}
      {i.cand_item_id && candDoubts(i).length ? (
        <span className="leading-snug whitespace-normal text-warning-foreground">À vérifier : {candDoubts(i).join(" · ")}</span>
      ) : null}
      <div className="flex items-center gap-1.5">
        <MoveOfferForm action={linkSupplierCodeAction.bind(null, i.product_id)} label="Lier" placeholder="Code SA" inputClassName="w-32" />
        {isAdmin ? <TermsButton i={i} rules={rules} minMargin={minMargin} /> : null}
      </div>
    </div>
  );
}

async function ChangeLog() {
  const user = await requireRole("analyst");
  const canApply = hasRole(user, "admin") && shopConfigured();
  const r = await load(() => getOwnPriceChanges(30));
  if (!r.ok) return null;
  const now = requestTime();
  return (
    <Panel title="Journal des modifications" description="Prix écrits sur verapara.tn depuis vparacomp. Seule la dernière modification d’un produit peut être annulée.">
      {r.data.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[56rem] text-sm">
            <thead className="bg-secondary/50 text-xs text-muted-foreground">
              <tr>
                <th className="px-4 py-2 text-start font-medium">Quand</th>
                <th className="px-2 py-2 text-start font-medium">Produit</th>
                <th className="px-2 py-2 text-end font-medium">Ancien → nouveau</th>
                <th className="px-2 py-2 text-end font-medium">Coût · min. marché</th>
                <th className="px-2 py-2 text-start font-medium">Par</th>
                <th className="px-4 py-2 text-end font-medium" />
              </tr>
            </thead>
            <tbody>
              {r.data.map((c) => (
                <tr key={c.id} className="border-t">
                  <td className="px-4 py-2 text-xs whitespace-nowrap text-muted-foreground">{relativeTime(c.created_at, now)}</td>
                  <td className="max-w-[22rem] px-2 py-2">
                    {c.slug ? (
                      <Link href={`/produit/${c.slug}`} className="line-clamp-1 hover:text-primary">
                        {c.product_name}
                      </Link>
                    ) : (
                      <span className="line-clamp-1">{c.product_name}</span>
                    )}
                  </td>
                  <td className="px-2 py-2 text-end tabular whitespace-nowrap">
                    {formatTnd(c.old_price_millimes)} → <span className="font-semibold">{formatTnd(c.new_price_millimes)}</span>
                  </td>
                  <td className="px-2 py-2 text-end text-xs tabular whitespace-nowrap text-muted-foreground">
                    {formatTnd(c.cost_millimes)} · {formatTnd(c.market_min_millimes)}
                  </td>
                  <td className="px-2 py-2 text-xs text-muted-foreground">
                    {c.user_email ?? "—"} · {c.source === "revert" ? "annulation" : c.source === "manual" ? "saisi" : "proposé"}
                    {c.status === "reverted" && c.source !== "revert" ? " · annulé" : ""}
                  </td>
                  <td className="px-4 py-2 text-end">
                    {canApply && c.can_revert ? (
                      <ActionButton action={revertOwnPriceAction.bind(null, c.id)} variant="ghost" className="h-7 text-xs" confirm={`Remettre ${formatTnd(c.old_price_millimes)} sur verapara.tn ?`}>
                        Annuler
                      </ActionButton>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty>Aucun prix appliqué pour l’instant.</Empty>
      )}
    </Panel>
  );
}
