import { Download } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { AdminPageHeader, Empty, LinkPager, Panel, TableSkeleton } from "@/components/admin/ui";
import { DatabaseUnavailable } from "@/components/common/states";
import { ProductImage } from "@/components/product/product-image";
import { Button } from "@/components/ui/button";
import { requireRole } from "@/lib/auth/session";
import { formatNumber } from "@/lib/format";
import { formatTnd } from "@/lib/money";
import { getMissingFromOwnStore } from "@/lib/queries/admin";
import { load } from "@/lib/queries/safe";

export const metadata: Metadata = { title: "Absents de VeraPara" };

export default function MissingPage({ searchParams }: PageProps<"/admin/manquants">) {
  return (
    <>
      <AdminPageHeader
        title="Produits absents de VeraPara"
        description="Produits en stock chez au moins un concurrent et qu’aucune offre VeraPara active ne propose (ou que le rapprochement n’a pas reconnus : vérifiez les correspondances)."
      />
      <Suspense fallback={<Panel><TableSkeleton rows={12} /></Panel>}>
        <Missing searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function Missing({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireRole("analyst");
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.slice(0, 120) : undefined;
  const page = Math.min(5000, Math.max(1, Number(sp.page) || 1));
  const r = await load(() => getMissingFromOwnStore({ page, q }));
  if (!r.ok) return <DatabaseUnavailable error={r.error === "unavailable" ? r.message : undefined} />;
  const { items, total, pageCount } = r.data;
  return (
    <Panel>
      <form method="get" className="flex flex-wrap items-end gap-2 border-b p-4">
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          Recherche
          <input name="q" defaultValue={q ?? ""} placeholder="Nom, marque…" className="h-9 w-64 rounded-lg border bg-background px-3 text-sm text-foreground" />
        </label>
        <Button type="submit" size="sm" className="h-9">
          Filtrer
        </Button>
        <span className="text-sm text-muted-foreground tabular">{formatNumber(total)} produits</span>
        <Button asChild variant="outline" size="sm" className="ms-auto h-9">
          <a href={`/api/admin/export?kind=missing${q ? `&q=${encodeURIComponent(q)}` : ""}`}>
            <Download className="size-4" aria-hidden /> CSV
          </a>
        </Button>
      </form>
      {items.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[44rem] text-sm">
            <thead className="bg-secondary/50 text-xs text-muted-foreground">
              <tr>
                <th className="px-4 py-2 text-start font-medium">Produit</th>
                <th className="px-2 py-2 text-end font-medium">Concurrents (en stock)</th>
                <th className="px-2 py-2 text-end font-medium">Prix min.</th>
                <th className="px-4 py-2 text-end font-medium">Prix max.</th>
              </tr>
            </thead>
            <tbody>
              {items.map((p) => (
                <tr key={p.id} className="border-t">
                  <td className="px-4 py-2">
                    <div className="flex items-center gap-3">
                      <ProductImage src={p.image_url} alt="" className="size-10 shrink-0 rounded-md border" />
                      <div className="min-w-0">
                        <Link href={`/produit/${p.slug}`} className="line-clamp-1 font-medium hover:text-primary" title={p.name}>
                          {p.name}
                        </Link>
                        <span className="text-xs text-muted-foreground">{p.brand_name ?? "Marque inconnue"}</span>
                      </div>
                    </div>
                  </td>
                  <td className="px-2 py-2 text-end tabular">
                    {p.offer_count} ({p.in_stock_offer_count})
                  </td>
                  <td className="px-2 py-2 text-end tabular">{formatTnd(p.min_price_millimes)}</td>
                  <td className="px-4 py-2 text-end tabular">{formatTnd(p.max_price_millimes)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty>Aucun produit absent de VeraPara pour ces critères.</Empty>
      )}
      <LinkPager page={page} pageCount={pageCount} basePath="/admin/manquants" sp={sp} />
    </Panel>
  );
}
