import { ArrowRight, BadgePercent, Barcode, Clock3, Scale, Store } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { CategoryIcon } from "@/components/common/category-icon";
import { DatabaseUnavailable, EmptyState } from "@/components/common/states";
import { ProductGrid, ProductGridSkeleton } from "@/components/product/product-card";
import { SearchBox } from "@/components/site/search-box";
import { formatNumber, relativeTime } from "@/lib/format";
import { cachedCategories, cachedMerchants, cachedProductList, cachedStats, cachedTopBrands } from "@/lib/queries/public";
import { load } from "@/lib/queries/safe";
import { slugify } from "@/lib/text/normalize";

export default function HomePage() {
  return (
    <>
      <section className="border-b bg-gradient-to-b from-accent/60 to-background">
        <div className="container-page py-12 sm:py-16">
          <div className="max-w-2xl">
            <p className="mb-3 inline-flex items-center gap-1.5 rounded-full border bg-card px-2.5 py-1 text-xs font-medium text-muted-foreground">
              <Scale className="size-3.5 text-primary" aria-hidden />
              Comparateur indépendant de parapharmacies tunisiennes
            </p>
            <h1 className="text-3xl font-bold tracking-tight text-balance sm:text-[2.6rem] sm:leading-[1.1]">
              Le bon prix pour vos soins, <span className="text-primary">en un coup d’œil.</span>
            </h1>
            <p className="mt-4 max-w-xl text-base text-muted-foreground text-pretty">
              Comparez les prix d’un même produit chez les principales parapharmacies en ligne, suivez leur évolution et soyez alerté
              quand ils baissent.
            </p>
            <SearchBox className="mt-6 max-w-xl" />
            <p className="mt-2.5 flex items-center gap-1.5 text-xs text-muted-foreground">
              <Barcode className="size-3.5" aria-hidden /> Astuce : saisissez un code-barres (EAN) pour trouver le produit exact.
            </p>
          </div>
          <Suspense fallback={<StatsSkeleton />}>
            <Stats />
          </Suspense>
        </div>
      </section>

      <div className="container-page space-y-14 py-12">
        <Section title="Les plus grands écarts de prix" description="Même produit, prix très différents selon la parapharmacie." href="/produits?sort=offers">
          <Suspense fallback={<ProductGridSkeleton count={5} />}>
            <ProductRow kind="compared" />
          </Suspense>
        </Section>

        <Section title="Catégories" href="/categories">
          <Suspense fallback={<ChipsSkeleton />}>
            <Categories />
          </Suspense>
        </Section>

        <Section title="Promotions en cours" description="Remises affichées par les marchands, produits en stock." href="/promotions">
          <Suspense fallback={<ProductGridSkeleton count={5} />}>
            <ProductRow kind="promotions" />
          </Suspense>
        </Section>

        <Section title="Marques populaires" href="/marques">
          <Suspense fallback={<ChipsSkeleton />}>
            <Brands />
          </Suspense>
        </Section>

        <Section title="Prix récemment vérifiés" href="/produits?sort=recent">
          <Suspense fallback={<ProductGridSkeleton count={5} />}>
            <ProductRow kind="recent" />
          </Suspense>
        </Section>

        <Section title="Parapharmacies comparées" href="/marchands">
          <Suspense fallback={<ChipsSkeleton />}>
            <Merchants />
          </Suspense>
        </Section>

        <HowItWorks />
      </div>
    </>
  );
}

function Section({ title, description, href, children }: { title: string; description?: string; href?: string; children: React.ReactNode }) {
  const id = `h-${slugify(title, 40)}`;
  return (
    <section aria-labelledby={id}>
      <div className="mb-4 flex items-end justify-between gap-4">
        <div>
          <h2 id={id} className="text-lg font-bold tracking-tight sm:text-xl">
            {title}
          </h2>
          {description ? <p className="mt-0.5 text-sm text-muted-foreground">{description}</p> : null}
        </div>
        {href ? (
          <Link href={href} className="inline-flex shrink-0 items-center gap-1 text-sm font-medium text-primary hover:underline">
            Tout voir <ArrowRight className="size-3.5 rtl:rotate-180" aria-hidden />
          </Link>
        ) : null}
      </div>
      {children}
    </section>
  );
}

async function Stats() {
  const r = await load(() => cachedStats());
  if (!r.ok || !r.data) return null;
  const s = r.data;
  const items = [
    { label: "produits référencés", value: formatNumber(s.products) },
    { label: "comparés chez plusieurs marchands", value: formatNumber(s.compared) },
    { label: "parapharmacies", value: formatNumber(s.merchants) },
    { label: "dernière mise à jour", value: relativeTime(s.last_sync) },
  ];
  return (
    <dl className="mt-10 grid max-w-3xl grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
      {items.map((i) => (
        <div key={i.label} className="fade-in">
          <dt className="text-xs text-muted-foreground">{i.label}</dt>
          <dd className="text-xl font-bold tabular first-letter:uppercase">{i.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function StatsSkeleton() {
  return (
    <div className="mt-10 grid max-w-3xl grid-cols-2 gap-6 sm:grid-cols-4" aria-hidden>
      {Array.from({ length: 4 }, (_, i) => (
        <div key={i} className="space-y-1.5">
          <div className="h-3 w-24 animate-pulse rounded bg-muted" />
          <div className="h-6 w-16 animate-pulse rounded bg-muted" />
        </div>
      ))}
    </div>
  );
}

async function ProductRow({ kind }: { kind: "promotions" | "recent" | "compared" }) {
  const r = await load(() => cachedProductList(kind, 10));
  if (!r.ok) return <DatabaseUnavailable error={r.error === "unavailable" ? r.message : undefined} />;
  if (!r.data.length)
    return (
      <EmptyState
        icon={kind === "promotions" ? BadgePercent : Clock3}
        title="Rien à afficher pour le moment"
        description="Les données apparaîtront après la première synchronisation des marchands."
      />
    );
  return <ProductGrid items={r.data} priorityCount={kind === "compared" ? 5 : 0} />;
}

async function Categories() {
  const r = await load(() => cachedCategories());
  if (!r.ok || !r.data.length) return <p className="text-sm text-muted-foreground">Aucune catégorie pour le moment.</p>;
  return (
    <ul className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
      {r.data.slice(0, 12).map((c) => (
        <li key={c.slug}>
          <Link
            href={`/categories/${c.slug}`}
            className="flex items-center gap-3 rounded-xl border bg-card p-3 transition-colors hover:border-primary/40 hover:bg-accent/40"
          >
            <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-foreground">
              <CategoryIcon slug={c.slug} className="size-4.5" />
            </span>
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium">{c.name}</span>
              <span className="text-xs text-muted-foreground tabular">{formatNumber(c.product_count)} produits</span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

async function Brands() {
  const r = await load(() => cachedTopBrands(18));
  if (!r.ok || !r.data.length) return <p className="text-sm text-muted-foreground">Aucune marque pour le moment.</p>;
  return (
    <ul className="flex flex-wrap gap-2">
      {r.data.map((b) => (
        <li key={b.slug}>
          <Link
            href={`/marques/${b.slug}`}
            className="inline-flex items-center gap-2 rounded-full border bg-card px-3.5 py-1.5 text-sm font-medium transition-colors hover:border-primary/40 hover:text-primary"
          >
            {b.name}
            <span className="text-xs font-normal text-muted-foreground tabular">{b.product_count}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

async function Merchants() {
  const r = await load(() => cachedMerchants());
  if (!r.ok || !r.data.length) return <p className="text-sm text-muted-foreground">Aucun marchand synchronisé.</p>;
  return (
    <ul className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
      {r.data.map((m) => (
        <li key={m.slug}>
          <Link href={`/marchands/${m.slug}`} className="flex items-center gap-3 rounded-xl border bg-card p-3 transition-colors hover:border-primary/40">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-secondary">
              <Store className="size-4 text-muted-foreground" aria-hidden />
            </span>
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium">{m.name}</span>
              <span className="text-xs text-muted-foreground tabular">{formatNumber(m.offers)} offres</span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function ChipsSkeleton() {
  return (
    <div className="flex flex-wrap gap-2" aria-hidden>
      {Array.from({ length: 10 }, (_, i) => (
        <div key={i} className="h-9 w-28 animate-pulse rounded-full bg-muted" />
      ))}
    </div>
  );
}

function HowItWorks() {
  const steps = [
    { t: "Relevé automatique", d: "Les catalogues publics des parapharmacies sont relus régulièrement, dans le respect de leurs règles d’accès (robots.txt)." },
    { t: "Rapprochement prudent", d: "Un même produit est identifié par son code-barres, sa référence, sa marque et sa contenance. Les formats différents ne sont jamais fusionnés." },
    { t: "Prix transparents", d: "Chaque prix indique sa date de vérification. Les offres anciennes ou indisponibles sont clairement signalées." },
  ];
  return (
    <section aria-labelledby="h-how" className="rounded-2xl border bg-card p-6 sm:p-8">
      <h2 id="h-how" className="text-lg font-bold tracking-tight">
        Comment ça marche ?
      </h2>
      <ol className="mt-5 grid gap-6 sm:grid-cols-3">
        {steps.map((s, i) => (
          <li key={s.t} className="flex gap-3">
            <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-sm font-semibold text-primary-foreground tabular">
              {i + 1}
            </span>
            <div>
              <h3 className="text-sm font-semibold">{s.t}</h3>
              <p className="mt-1 text-sm text-muted-foreground">{s.d}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
