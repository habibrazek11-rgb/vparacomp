import { ArrowLeftRight, Merge, Sparkles } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ActionButton } from "@/components/admin/action-button";
import { AdminPageHeader, Empty, Panel, ScopeTabs, TableSkeleton } from "@/components/admin/ui";
import { DatabaseUnavailable } from "@/components/common/states";
import { ProductImage } from "@/components/product/product-image";
import { dismissDuplicateAction, mergeCertainDuplicatesAction, mergeProductsAction } from "@/lib/actions/admin";
import { requireRole } from "@/lib/auth/session";
import { formatTnd } from "@/lib/money";
import { getDuplicateCandidates, type DuplicatePair } from "@/lib/queries/admin";
import { load } from "@/lib/queries/safe";

export const metadata: Metadata = { title: "Doublons" };

export default function DuplicatesPage({ searchParams }: PageProps<"/admin/doublons">) {
  return (
    <>
      <AdminPageHeader
        title="Doublons probables"
        description="Produits canoniques de même marque, même contenance, même SPF, même quantité et même type (coffret ou non), aux noms très proches, jamais vendus ensemble par un même marchand. « Fusionner les certains » fusionne seulement les paires dont toutes les fiches concordent (mêmes mots ou même code-barres, mêmes chiffres, aucune variante, prix proches) ; les autres restent ici pour vous."
        actions={
          <ActionButton action={mergeCertainDuplicatesAction} variant="default" confirm="Fusionner toutes les paires certaines (mêmes mots ou même code-barres, prix proches) ?">
            <Sparkles className="size-4" aria-hidden /> Fusionner les certains
          </ActionButton>
        }
      />
      <Suspense fallback={<Panel><TableSkeleton rows={10} /></Panel>}>
        <Pairs searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function Pairs({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireRole("analyst");
  const sp = await searchParams;
  const scope = sp.scope === "all" ? "all" : "verapara";
  const r = await load(() => getDuplicateCandidates(60, 0.55, scope === "verapara"));
  if (!r.ok) return <DatabaseUnavailable error={r.error === "unavailable" ? r.message : undefined} />;
  const tabs = <ScopeTabs scope={scope} basePath="/admin/doublons" />;
  if (!r.data.length)
    return (
      <Panel title="Aucun doublon" actions={tabs}>
        <Empty>{scope === "verapara" ? "Aucun doublon probable pour les produits VeraPara." : "Aucun doublon probable détecté."}</Empty>
      </Panel>
    );
  return (
    <Panel
      title={`${r.data.length}${r.data.length === 60 ? "+" : ""} paire${r.data.length > 1 ? "s" : ""} à examiner`}
      description={scope === "verapara" ? "Produits vendus sur verapara.tn uniquement" : "Tout le catalogue"}
      actions={tabs}
    >
      <ul className="divide-y">
        {r.data.map((d) => {
          // Keep the product with more offers as the merge target.
          const [keep, drop] = d.b_offers > d.a_offers ? (["b", "a"] as const) : (["a", "b"] as const);
          return (
            <li key={`${d.a_id}-${d.b_id}`} className="grid gap-3 p-4 lg:grid-cols-[1fr_auto_1fr_auto] lg:items-center">
              <Side d={d} side="a" />
              <div className="text-center">
                <ArrowLeftRight className="mx-auto hidden size-4 text-muted-foreground lg:block" aria-hidden />
                <span className="text-sm font-bold tabular">{Math.round(d.similarity * 100)} %</span>
              </div>
              <Side d={d} side="b" />
              <div className="flex flex-wrap gap-1.5 lg:flex-col">
                <ActionButton
                  action={mergeProductsAction.bind(null, d[`${drop}_id`], d[`${keep}_id`])}
                  variant="default"
                  confirm={`Fusionner « ${d[`${drop}_name`]} » dans « ${d[`${keep}_name`]} » ?`}
                >
                  <Merge className="size-4" aria-hidden /> Fusionner
                </ActionButton>
                <ActionButton action={dismissDuplicateAction.bind(null, d.a_id, d.b_id)}>Produits différents</ActionButton>
              </div>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

function Side({ d, side }: { d: DuplicatePair; side: "a" | "b" }) {
  return (
    <div className="flex min-w-0 gap-3">
      <ProductImage src={d[`${side}_image`]} alt="" className="size-14 shrink-0 rounded-md border" />
      <div className="min-w-0">
        <p className="text-[11px] text-muted-foreground">
          #{d[`${side}_id`]} · {d.brand_name}
        </p>
        <Link href={`/produit/${d[`${side}_slug`]}`} className="line-clamp-2 text-sm font-medium hover:text-primary">
          {d[`${side}_name`]}
        </Link>
        <p className="text-xs text-muted-foreground tabular">
          {d[`${side}_offers`]} offre{d[`${side}_offers`] > 1 ? "s" : ""} · dès {formatTnd(d[`${side}_min`])}
        </p>
      </div>
    </div>
  );
}
