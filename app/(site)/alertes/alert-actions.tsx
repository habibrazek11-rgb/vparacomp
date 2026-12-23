"use client";

import { Trash2 } from "lucide-react";
import { useEffect, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { deletePriceAlertAction, markAlertsSeenAction } from "@/lib/actions/user";

export function AlertActions({ productId }: { productId: number }) {
  const [pending, start] = useTransition();
  return (
    <Button
      variant="ghost"
      size="icon"
      disabled={pending}
      aria-label="Supprimer l’alerte"
      onClick={() =>
        start(async () => {
          const r = await deletePriceAlertAction(productId);
          if (r.ok) toast.success("Alerte supprimée");
          else toast.error(r.error);
        })
      }
    >
      <Trash2 className="size-4" />
    </Button>
  );
}

/** Marks triggered alerts as seen once the page has been displayed. */
export function MarkSeen() {
  useEffect(() => {
    const t = setTimeout(() => void markAlertsSeenAction(), 2500);
    return () => clearTimeout(t);
  }, []);
  return null;
}
