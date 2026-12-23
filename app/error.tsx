"use client";

import { RotateCcw, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";

export default function ErrorPage({ reset, error }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main id="contenu" className="container-page flex flex-1 flex-col items-center justify-center py-24 text-center">
      <div className="mb-4 flex size-12 items-center justify-center rounded-full bg-destructive/10">
        <TriangleAlert className="size-6 text-destructive" aria-hidden />
      </div>
      <h1 className="text-2xl font-bold">Une erreur est survenue</h1>
      <p className="mt-2 max-w-md text-sm text-muted-foreground">
        Le service est momentanément indisponible. Réessayez dans quelques instants.
        {error.digest ? <span className="mt-1 block text-xs">Référence : {error.digest}</span> : null}
      </p>
      <Button onClick={reset} className="mt-6">
        <RotateCcw className="size-4" aria-hidden /> Réessayer
      </Button>
    </main>
  );
}
