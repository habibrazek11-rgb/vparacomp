import { AlertTriangle, Layers, Sparkles, Trash2 } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ActionButton } from "@/components/admin/action-button";
import { LineEditor, LineTermsEditor, MergeLineSelect, ProductLineSelect } from "@/components/admin/line-forms";
import { MarginPicker } from "@/components/admin/margin-picker";
import { AdminPageHeader, Empty, Panel, TableSkeleton } from "@/components/admin/ui";
import { DatabaseUnavailable } from "@/components/common/states";
import { deleteLineAction, deleteLineTermsAction, detectLinesAction, endLineTermsAction } from "@/lib/actions/lines";
import { hasRole, requireRole } from "@/lib/auth/session";
import { formatNumber } from "@/lib/format";
import { formatPercent, formatTnd } from "@/lib/money";
import { getBrandLines, getLineBrands, type LineTermsRow, type LineWithProducts } from "@/lib/queries/lines";
import type { BoardRow } from "@/lib/queries/pricing";
import { load } from "@/lib/queries/safe";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Gammes et conditions d’achat" };

type SP = Promise<Record<string, string | string[] | undefined>>;

export default function LinesPage({ searchParams }: PageProps<"/admin/gammes">) {
  return (
    <>
      <AdminPageHeader
        title="Gammes et conditions d’achat"
        description={
          <>
            Remise et promotion N+M par gamme (ou pour toute la marque), avec période et dépôt. Ordre de priorité pour chaque valeur :{" "}
            <strong>conditions du produit</strong> (« Négocier » dans Tarifs) → <strong>gamme</strong> → <strong>toute la marque</strong> → Santé Access. Une seule
            condition par gamme à la fois : les périodes ne peuvent pas se chevaucher.
          </>
        }
        actions={
          <ActionButton action={detectLinesAction.bind(null, undefined)} variant="outline" confirm="Détecter les gammes de toutes les marques ? Les gammes et classements faits à la main sont conservés.">
            <Sparkles className="size-4" aria-hidden /> Détecter les gammes
          </ActionButton>
        }
      />
      <Suspense fallback={<Panel><TableSkeleton rows={12} /></Panel>}>
        <Content searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function Content({ searchParams }: { searchParams: SP }) {
  const user = await requireRole("analyst");
  const isAdmin = hasRole(user, "admin");
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim().toLowerCase() : "";
  const brands = await load(() => getLineBrands());
  if (!brands.ok) return <DatabaseUnavailable error={brands.error === "unavailable" ? brands.message : undefined} />;
  const list = brands.data.filter((b) => !q || b.name.toLowerCase().includes(q));
  const slug = typeof sp.marque === "string" ? sp.marque : brands.data[0]?.slug;

  return (
    <div className="grid gap-4 lg:grid-cols-[16rem_minmax(0,1fr)]">
      <aside className="rounded-xl border bg-card lg:sticky lg:top-4 lg:max-h-[calc(100dvh-6rem)] lg:self-start lg:overflow-y-auto">
        <form method="get" className="border-b p-2">
          {slug ? <input type="hidden" name="marque" value={slug} /> : null}
          <input name="q" defaultValue={q} placeholder="Chercher une marque…" aria-label="Chercher une marque" className="h-8 w-full rounded-md border bg-background px-2 text-sm" />
        </form>
        <nav aria-label="Marques" className="p-1">
          {list.map((b) => (
            <Link
              key={b.id}
              href={`/admin/gammes?marque=${encodeURIComponent(b.slug)}${q ? `&q=${encodeURIComponent(q)}` : ""}`}
              aria-current={b.slug === slug ? "page" : undefined}
              className={cn(
                "flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-sm",
                b.slug === slug ? "bg-primary text-primary-foreground" : "hover:bg-secondary",
              )}
            >
              <span className="truncate">{b.name}</span>
              <span className={cn("flex shrink-0 items-center gap-1 text-[11px] tabular", b.slug === slug ? "text-primary-foreground/80" : "text-muted-foreground")}>
                {b.active_terms ? <span className={cn("rounded px-1 font-semibold", b.slug === slug ? "bg-primary-foreground/20" : "bg-amber-100 text-amber-900 dark:bg-amber-500/20 dark:text-amber-200")}>{b.active_terms}</span> : null}
                {b.lines ? `${b.lines} g · ` : ""}
                {b.products}
              </span>
            </Link>
          ))}
          {!list.length ? <p className="p-3 text-xs text-muted-foreground">Aucune marque.</p> : null}
        </nav>
      </aside>
      <div className="min-w-0">{slug ? <BrandDetail slug={slug} isAdmin={isAdmin} /> : <Empty>Aucune marque vendue par VeraPara.</Empty>}</div>
    </div>
  );
}

async function BrandDetail({ slug, isAdmin }: { slug: string; isAdmin: boolean }) {
  const r = await load(() => getBrandLines(slug));
  if (!r.ok) return <DatabaseUnavailable error={r.error === "unavailable" ? r.message : undefined} />;
  if (!r.data) return <Empty>Marque introuvable.</Empty>;
  const { brand, lines, unassigned, brandTerms, minMargin, productCount } = r.data;
  const lineOptions = lines.map((l) => ({ id: l.id!, name: l.name }));
  const inLine = productCount - unassigned.length;

  return (
    <div className="space-y-4">
      <section className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-xl border bg-card p-4">
        <div className="me-auto">
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <Layers className="size-5 text-primary" aria-hidden /> {brand.name}
          </h2>
          <p className="text-xs text-muted-foreground">
            {formatNumber(productCount)} produit(s) VeraPara · {lines.length} gamme(s) · {formatNumber(inLine)} classé(s)
            {unassigned.length ? ` · ${unassigned.length} sans gamme` : ""}
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          Marge par défaut
          {isAdmin ? <MarginPicker scope={{ kind: "default" }} value={minMargin} effective={minMargin} /> : <strong>{formatPercent(minMargin)}</strong>}
          <span className="ms-2">Marge {brand.name}</span>
          {isAdmin ? (
            <MarginPicker scope={{ kind: "brand", id: brand.id }} value={brand.margin_percent} effective={minMargin} source="défaut" />
          ) : (
            <strong>{formatPercent(brand.margin_percent ?? minMargin)}</strong>
          )}
        </div>
        {isAdmin ? (
          <div className="flex items-center gap-2">
            <ActionButton action={detectLinesAction.bind(null, brand.id)} className="h-8">
              <Sparkles className="size-4" aria-hidden /> Détecter
            </ActionButton>
            <LineEditor brandId={brand.id} />
          </div>
        ) : null}
      </section>

      <Panel
        title="Toute la marque"
        description="Conditions valables pour tous les produits de la marque qui n’ont pas de condition de gamme en cours."
        actions={isAdmin ? <LineTermsEditor brandId={brand.id} lineId={null} target={`${brand.name} : toute la marque`} productCount={productCount} /> : null}
      >
        <TermsTable terms={brandTerms} brandId={brand.id} lineId={null} target={`${brand.name} : toute la marque`} productCount={productCount} isAdmin={isAdmin} />
      </Panel>

      {lines.map((l) => (
        <LinePanel
          key={l.id}
          line={l}
          brandId={brand.id}
          brandName={brand.name}
          inheritedMargin={brand.margin_percent ?? minMargin}
          inheritedFrom={brand.margin_percent !== null ? "marque" : "défaut"}
          lineOptions={lineOptions}
          isAdmin={isAdmin}
        />
      ))}

      <Panel title={`Sans gamme (${unassigned.length})`} description="Choisissez la gamme de chaque produit, ou créez une gamme avec un mot-clé de son titre.">
        {unassigned.length ? <ProductTable rows={unassigned} lineOptions={lineOptions} isAdmin={isAdmin} /> : <Empty>Tous les produits sont classés.</Empty>}
      </Panel>
    </div>
  );
}

function LinePanel({
  line,
  brandId,
  brandName,
  inheritedMargin,
  inheritedFrom,
  lineOptions,
  isAdmin,
}: {
  line: LineWithProducts;
  brandId: number;
  brandName: string;
  inheritedMargin: number;
  inheritedFrom: string;
  lineOptions: { id: number; name: string }[];
  isAdmin: boolean;
}) {
  const id = line.id!;
  const target = `${brandName} ${line.name}`;
  const own = line.products.filter(hasOwnTerms).length;
  const low = line.products.filter((p) => p.suggestion.marginPercent !== null && p.suggestion.marginPercent < p.target_margin).length;
  return (
    <Panel
      title={`${line.name} · ${line.products.length} produit(s)`}
      description={
        <span className="flex flex-wrap items-center gap-1.5">
          {line.keywords.map((k) => (
            <span key={k} className="rounded bg-secondary px-1.5 py-px font-mono text-[11px]">
              {k}
            </span>
          ))}
          {own ? <span className="text-muted-foreground">· {own} avec leurs propres conditions</span> : null}
          {low ? (
            <span className="inline-flex items-center gap-0.5 font-medium text-warning-foreground">
              <AlertTriangle className="size-3" aria-hidden /> {low} sous la marge cible au prix actuel
            </span>
          ) : null}
        </span>
      }
      actions={
        isAdmin ? (
          <div className="flex items-center gap-1">
            <span className="me-1 text-xs text-muted-foreground">Marge</span>
            <MarginPicker scope={{ kind: "line", id }} value={line.margin_percent} effective={inheritedMargin} source={inheritedFrom} />
            <LineTermsEditor brandId={brandId} lineId={id} target={target} productCount={line.products.length} />
            <LineEditor brandId={brandId} line={{ id, name: line.name, keywords: line.keywords }} />
            <MergeLineSelect line={{ id, name: line.name }} others={lineOptions.filter((o) => o.id !== id)} />
            <ActionButton
              action={deleteLineAction.bind(null, id)}
              variant="ghost"
              className="h-7 px-1.5 text-destructive"
              title="Supprimer la gamme"
              confirm={`Supprimer la gamme « ${line.name} » et ses conditions ? Ses produits passent sans gamme.`}
            >
              <Trash2 className="size-3.5" aria-hidden />
            </ActionButton>
          </div>
        ) : null
      }
    >
      {line.terms.length ? <TermsTable terms={line.terms} brandId={brandId} lineId={id} target={target} productCount={line.products.length} isAdmin={isAdmin} /> : null}
      <details className="group border-t first:border-t-0">
        <summary className="cursor-pointer px-4 py-2 text-xs font-medium text-primary select-none hover:bg-secondary/50">
          <span className="group-open:hidden">Voir les {line.products.length} produit(s), coût et marge</span>
          <span className="hidden group-open:inline">Masquer les produits</span>
        </summary>
        {line.products.length ? <ProductTable rows={line.products} lineOptions={lineOptions} isAdmin={isAdmin} /> : <Empty>Aucun produit dans cette gamme.</Empty>}
      </details>
    </Panel>
  );
}

const STATE: Record<LineTermsRow["state"], { label: string; className: string }> = {
  active: { label: "En cours", className: "bg-primary/15 text-primary" },
  future: { label: "À venir", className: "bg-sky-100 text-sky-900 dark:bg-sky-500/20 dark:text-sky-200" },
  past: { label: "Terminée", className: "bg-secondary text-muted-foreground" },
};

function frDate(iso: string | null) {
  if (!iso) return null;
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
}

function totalReduction(t: { discount_percent: number | null; promo_buy_qty: number | null; promo_free_qty: number | null }) {
  const b = t.promo_buy_qty ?? 0;
  const f = t.promo_free_qty ?? 0;
  const factor = (1 - (t.discount_percent ?? 0) / 100) * (b > 0 && f > 0 ? b / (b + f) : 1);
  return Math.round((1 - factor) * 1000) / 10;
}

function TermsTable({
  terms,
  brandId,
  lineId,
  target,
  productCount,
  isAdmin,
}: {
  terms: LineTermsRow[];
  brandId: number;
  lineId: number | null;
  target: string;
  productCount: number;
  isAdmin: boolean;
}) {
  if (!terms.length) return <p className="px-4 py-3 text-xs text-muted-foreground">Aucune condition : valeurs Santé Access.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[44rem] text-sm">
        <thead className="bg-secondary/50 text-xs text-muted-foreground">
          <tr>
            <th className="px-4 py-1.5 text-start font-medium">Statut</th>
            <th className="px-2 py-1.5 text-end font-medium">Remise</th>
            <th className="px-2 py-1.5 text-end font-medium">Promo</th>
            <th className="px-2 py-1.5 text-end font-medium">Réduction totale</th>
            <th className="px-2 py-1.5 text-start font-medium">Période</th>
            <th className="px-2 py-1.5 text-start font-medium">Dépôt · note</th>
            <th className="px-4 py-1.5" />
          </tr>
        </thead>
        <tbody>
          {terms.map((t) => (
            <tr key={t.id} className={cn("border-t", t.state === "past" && "text-muted-foreground")}>
              <td className="px-4 py-1.5">
                <span className={cn("rounded px-1.5 py-px text-[11px] font-semibold", STATE[t.state].className)}>{STATE[t.state].label}</span>
              </td>
              <td className="px-2 py-1.5 text-end tabular">{t.discount_percent !== null ? formatPercent(t.discount_percent) : "—"}</td>
              <td className="px-2 py-1.5 text-end tabular">{t.promo_buy_qty !== null && t.promo_free_qty ? `${t.promo_buy_qty}+${t.promo_free_qty}` : "—"}</td>
              <td className="px-2 py-1.5 text-end font-semibold tabular">{formatPercent(totalReduction(t))}</td>
              <td className="px-2 py-1.5 text-xs whitespace-nowrap">
                {t.starts_on ? `du ${frDate(t.starts_on)}` : "depuis toujours"} {t.ends_on ? `au ${frDate(t.ends_on)}` : "· sans fin"}
              </td>
              <td className="max-w-[16rem] px-2 py-1.5 text-xs">
                <span className="line-clamp-2" title={[t.depot, t.note, t.updated_by_email].filter(Boolean).join(" · ")}>
                  {[t.depot, t.note].filter(Boolean).join(" · ") || "—"}
                </span>
              </td>
              <td className="px-4 py-1.5 text-end whitespace-nowrap">
                {isAdmin ? (
                  <span className="inline-flex items-center gap-0.5">
                    <LineTermsEditor brandId={brandId} lineId={lineId} target={target} productCount={productCount} value={t} />
                    {t.state === "active" && t.ends_on === null ? (
                      <ActionButton action={endLineTermsAction.bind(null, t.id)} variant="ghost" className="h-7 px-1.5 text-xs" confirm="Terminer cette condition aujourd’hui ?">
                        Terminer
                      </ActionButton>
                    ) : null}
                    <ActionButton action={deleteLineTermsAction.bind(null, t.id)} variant="ghost" className="h-7 px-1.5 text-destructive" title="Supprimer" confirm="Supprimer cette condition ?">
                      <Trash2 className="size-3.5" aria-hidden />
                    </ActionButton>
                  </span>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function hasOwnTerms(p: BoardRow) {
  return p.terms_discount !== null || p.terms_promo_buy !== null || p.terms_ttc !== null;
}

/** Where each value of the cost comes from. */
function Source({ kind }: { kind: "produit" | "gamme" | "marque" | "SA" | null }) {
  if (!kind) return null;
  const cls =
    kind === "produit"
      ? "bg-warning/20 text-warning-foreground"
      : kind === "gamme" || kind === "marque"
        ? "bg-primary/15 text-primary"
        : "bg-secondary text-muted-foreground";
  return <span className={cn("ms-1 rounded px-1 py-px text-[10px] font-semibold", cls)}>{kind}</span>;
}

function ProductTable({ rows, lineOptions, isAdmin }: { rows: (BoardRow & { manual_line: boolean })[]; lineOptions: { id: number; name: string }[]; isAdmin: boolean }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[60rem] text-[13px]">
        <thead className="bg-secondary/50 text-xs text-muted-foreground">
          <tr>
            <th className="px-4 py-1.5 text-start font-medium">Produit</th>
            <th className="px-2 py-1.5 text-end font-medium">Achat TTC</th>
            <th className="px-2 py-1.5 text-end font-medium">Remise</th>
            <th className="px-2 py-1.5 text-end font-medium">Promo</th>
            <th className="px-2 py-1.5 text-end font-medium">Coût net</th>
            <th className="px-2 py-1.5 text-end font-medium">Prix VeraPara</th>
            <th className="px-2 py-1.5 text-end font-medium">Marge</th>
            <th className="px-2 py-1.5 text-end font-medium">Cible</th>
            <th className="px-2 py-1.5 text-end font-medium">Min. marché</th>
            <th className="px-4 py-1.5 text-start font-medium">Gamme</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => {
            const fromLine = p.line_terms_id !== null ? (p.line_terms_line_id !== null ? "gamme" : "marque") : null;
            const discountSrc = p.terms_discount !== null ? "produit" : p.line_discount !== null ? fromLine : null;
            const promoSrc =
              p.terms_promo_buy !== null || p.terms_promo_free !== null
                ? "produit"
                : p.line_promo_buy !== null || p.line_promo_free !== null
                  ? fromLine
                  : p.supplier_promo_free
                    ? "SA"
                    : null;
            const m = p.suggestion.marginPercent;
            const low = m !== null && m < p.target_margin;
            return (
              <tr key={p.product_id} className="border-t">
                <td className="max-w-[22rem] px-4 py-1.5">
                  <Link href={`/admin/tarifs?q=${encodeURIComponent(p.name.slice(0, 60))}`} className="line-clamp-1 hover:text-primary" title={p.name}>
                    {p.name}
                  </Link>
                  {p.supplier_code ? <span className="text-[11px] text-muted-foreground">SA {p.supplier_code}</span> : <span className="text-[11px] text-warning-foreground">pas d’article Santé Access</span>}
                </td>
                <td className="px-2 py-1.5 text-end tabular">
                  {formatTnd(p.cost_ttc, { withUnit: false })}
                  {p.terms_ttc !== null ? <Source kind="produit" /> : null}
                </td>
                <td className="px-2 py-1.5 text-end tabular">
                  {p.discount ? formatPercent(p.discount) : "—"}
                  <Source kind={p.discount ? discountSrc : null} />
                </td>
                <td className="px-2 py-1.5 text-end tabular">
                  {p.promo_buy && p.promo_free ? `${p.promo_buy}+${p.promo_free}` : "—"}
                  <Source kind={p.promo_buy && p.promo_free ? promoSrc : null} />
                </td>
                <td className="px-2 py-1.5 text-end font-semibold tabular">{formatTnd(p.cost, { withUnit: false })}</td>
                <td className="px-2 py-1.5 text-end tabular">{formatTnd(p.own_price, { withUnit: false })}</td>
                <td className={cn("px-2 py-1.5 text-end tabular", p.suggestion.belowCost ? "font-semibold text-destructive" : low ? "text-warning-foreground" : "")}>
                  {m !== null ? formatPercent(m) : "—"}
                </td>
                <td className="px-2 py-1.5 text-end">
                  {isAdmin ? (
                    <MarginPicker compact scope={{ kind: "product", id: p.product_id }} value={p.terms_min_margin} effective={p.target_margin} source={p.margin_source} />
                  ) : (
                    formatPercent(p.target_margin)
                  )}
                </td>
                <td className="px-2 py-1.5 text-end tabular text-muted-foreground">{formatTnd(p.market_min, { withUnit: false })}</td>
                <td className="px-4 py-1.5">
                  {isAdmin ? (
                    <ProductLineSelect
                      key={`${p.product_line_id}-${p.manual_line}`}
                      productId={p.product_id}
                      lineId={p.product_line_id}
                      manual={p.manual_line}
                      lines={lineOptions}
                    />
                  ) : (
                    (p.product_line_name ?? "—")
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
