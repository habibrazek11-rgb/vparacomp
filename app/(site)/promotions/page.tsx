import type { Metadata } from "next";
import { CatalogView } from "@/components/catalog/catalog-view";
import { PageHeader } from "@/components/common/states";

export const metadata: Metadata = {
  title: "Promotions parapharmacie",
  description: "Les remises en cours dans les parapharmacies tunisiennes, produits en stock, triées par pourcentage de réduction.",
  alternates: { canonical: "/promotions" },
};

export default function PromotionsPage({ searchParams }: PageProps<"/promotions">) {
  return (
    <div className="container-page py-8">
      <PageHeader
        title="Promotions"
        description="Remises affichées par les marchands (prix barré). Vérifiez toujours le prix final sur le site du marchand."
      />
      <CatalogView searchParams={searchParams} fixed={{ promo: "1" }} basePath="/promotions" />
    </div>
  );
}
