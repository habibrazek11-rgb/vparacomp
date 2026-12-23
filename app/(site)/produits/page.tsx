import type { Metadata } from "next";
import { CatalogView } from "@/components/catalog/catalog-view";
import { PageHeader } from "@/components/common/states";

export const metadata: Metadata = {
  title: "Tous les produits",
  description: "Tous les produits de parapharmacie comparés en Tunisie, avec le prix le plus bas par marchand.",
  alternates: { canonical: "/produits" },
};

export default function ProductsPage({ searchParams }: PageProps<"/produits">) {
  return (
    <div className="container-page py-8">
      <PageHeader title="Tous les produits" description="Comparez les prix de chaque produit chez les parapharmacies suivies." />
      <CatalogView searchParams={searchParams} basePath="/produits" />
    </div>
  );
}
