import { ShieldAlert } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";

export default function Forbidden() {
  return (
    <main id="contenu" className="container-page flex flex-1 flex-col items-center justify-center py-24 text-center">
      <div className="mb-4 flex size-12 items-center justify-center rounded-full bg-destructive/10">
        <ShieldAlert className="size-6 text-destructive" aria-hidden />
      </div>
      <h1 className="text-2xl font-bold">Accès refusé</h1>
      <p className="mt-2 max-w-md text-sm text-muted-foreground">Cet espace est réservé à l’équipe VeraPara (rôle administrateur ou analyste).</p>
      <Button asChild className="mt-6">
        <Link href="/">Retour à l’accueil</Link>
      </Button>
    </main>
  );
}
