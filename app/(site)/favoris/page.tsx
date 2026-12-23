import { Heart } from "lucide-react";
import type { Metadata } from "next";
import { Suspense } from "react";
import { DatabaseUnavailable, EmptyState, PageHeader } from "@/components/common/states";
import { ProductGrid, ProductGridSkeleton } from "@/components/product/product-card";
import { requireUser } from "@/lib/auth/session";
import { load } from "@/lib/queries/safe";
import { getFavorites } from "@/lib/queries/user";

export const metadata: Metadata = { title: "Mes favoris", robots: { index: false } };

export default function FavoritesPage() {
  return (
    <div className="container-page py-8">
      <PageHeader title="Mes favoris" description="Les produits que vous suivez, avec leur meilleur prix actuel." />
      <Suspense fallback={<ProductGridSkeleton count={5} />}>
        <Favorites />
      </Suspense>
    </div>
  );
}

async function Favorites() {
  const user = await requireUser("/favoris");
  const r = await load(() => getFavorites(user.id));
  if (!r.ok) return <DatabaseUnavailable error={r.error === "unavailable" ? r.message : undefined} />;
  if (!r.data.length)
    return (
      <EmptyState
        icon={Heart}
        title="Aucun favori pour le moment"
        description="Ajoutez des produits à vos favoris depuis leur fiche pour retrouver rapidement leur meilleur prix."
        action={{ href: "/produits", label: "Parcourir les produits" }}
      />
    );
  return <ProductGrid items={r.data} />;
}
