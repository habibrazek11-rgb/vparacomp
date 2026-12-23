"use client";

import { Bell, BellRing, Heart, Loader2, Trash2 } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { deletePriceAlertAction, setPriceAlertAction, toggleFavoriteAction } from "@/lib/actions/user";
import { cn } from "@/lib/utils";

const fmt = (m: number) => (m / 1000).toLocaleString("fr-FR", { minimumFractionDigits: 3, maximumFractionDigits: 3 }).replace(/\u202f|\u00a0/g, " ") + " DT";

export function ProductUserActions({
  productId,
  loggedIn,
  initialFavorite,
  initialAlert,
  minPrice,
}: {
  productId: number;
  loggedIn: boolean;
  initialFavorite: boolean;
  initialAlert: number | null;
  minPrice: number | null;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [favorite, setFavorite] = useState(initialFavorite);
  const [alert, setAlert] = useState<number | null>(initialAlert);
  const [open, setOpen] = useState(false);
  const toInput = (m: number | null) => (m ? (m / 1000).toFixed(3).replace(".", ",") : "");
  // Default target: 10 % under the current best price, rounded to 100 millimes.
  const [target, setTarget] = useState(() => toInput(initialAlert ?? (minPrice ? Math.floor((minPrice * 0.9) / 100) * 100 : null)));
  const [pending, start] = useTransition();

  const toLogin = () => router.push(`/connexion?next=${encodeURIComponent(pathname)}`);

  const onFavorite = () => {
    if (!loggedIn) return toLogin();
    const optimistic = !favorite;
    setFavorite(optimistic);
    start(async () => {
      const r = await toggleFavoriteAction(productId);
      if (!r.ok) {
        setFavorite(!optimistic);
        if (r.needsLogin) toLogin();
        else toast.error(r.error);
        return;
      }
      setFavorite(r.favorite);
      toast.success(r.favorite ? "Ajouté à vos favoris" : "Retiré de vos favoris");
    });
  };

  const onSaveAlert = (e: React.FormEvent) => {
    e.preventDefault();
    start(async () => {
      const r = await setPriceAlertAction({ productId, target });
      if (!r.ok) {
        if (r.needsLogin) toLogin();
        else toast.error(r.error);
        return;
      }
      setAlert(r.targetMillimes);
      setOpen(false);
      toast.success(`Alerte créée : nous vous prévenons sous ${fmt(r.targetMillimes)}`);
    });
  };

  const onDeleteAlert = () =>
    start(async () => {
      const r = await deletePriceAlertAction(productId);
      if (!r.ok) return void toast.error(r.error);
      setAlert(null);
      setOpen(false);
      toast.success("Alerte supprimée");
    });

  return (
    <div className="flex flex-wrap gap-2">
      <Button variant="outline" onClick={onFavorite} disabled={pending} aria-pressed={favorite} className="h-10">
        <Heart className={cn("size-4", favorite && "fill-rose-500 text-rose-500")} aria-hidden />
        {favorite ? "Dans vos favoris" : "Ajouter aux favoris"}
      </Button>
      <Popover open={open} onOpenChange={(o) => (loggedIn ? setOpen(o) : o && toLogin())}>
        <PopoverTrigger asChild>
          <Button variant="outline" className="h-10">
            {alert ? <BellRing className="size-4 text-primary" aria-hidden /> : <Bell className="size-4" aria-hidden />}
            {alert ? `Alerte sous ${fmt(alert)}` : "Alerte de prix"}
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-72">
          <form onSubmit={onSaveAlert} className="space-y-3">
            <div>
              <p className="text-sm font-semibold">Être alerté d’une baisse</p>
              <p className="text-xs text-muted-foreground">L’alerte s’affiche dans votre espace quand un marchand passe sous ce prix (produit en stock).</p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="alert-target">Prix cible (DT)</Label>
              <Input
                id="alert-target"
                inputMode="decimal"
                placeholder="ex. 39,900"
                value={target}
                onChange={(e) => setTarget(e.target.value)}
                required
              />
              {minPrice ? <p className="text-[11px] text-muted-foreground">Meilleur prix actuel : {fmt(minPrice)}</p> : null}
            </div>
            <div className="flex gap-2">
              <Button type="submit" className="flex-1" disabled={pending}>
                {pending ? <Loader2 className="size-4 animate-spin" /> : null}
                {alert ? "Mettre à jour" : "Créer l’alerte"}
              </Button>
              {alert ? (
                <Button type="button" variant="ghost" size="icon" onClick={onDeleteAlert} disabled={pending} aria-label="Supprimer l’alerte">
                  <Trash2 className="size-4" />
                </Button>
              ) : null}
            </div>
          </form>
        </PopoverContent>
      </Popover>
    </div>
  );
}
