import { SearchX } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <main id="contenu" className="container-page flex flex-1 flex-col items-center justify-center py-24 text-center">
      <div className="mb-4 flex size-12 items-center justify-center rounded-full bg-accent">
        <SearchX className="size-6 text-accent-foreground" aria-hidden />
      </div>
      <h1 className="text-2xl font-bold">Page introuvable</h1>
      <p className="mt-2 max-w-md text-sm text-muted-foreground">Ce produit ou cette page n’existe pas ou n’est plus disponible.</p>
      <div className="mt-6 flex gap-2">
        <Button asChild>
          <Link href="/">Accueil</Link>
        </Button>
        <Button asChild variant="outline">
          <Link href="/produits">Tous les produits</Link>
        </Button>
      </div>
    </main>
  );
}
