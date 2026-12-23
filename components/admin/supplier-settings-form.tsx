"use client";

import { Loader2 } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { updateMinMarginAction, updateSupplierSettingsAction } from "@/lib/actions/suppliers";

export function SupplierSettingsForm({
  supplierId,
  isActive,
  syncFrequencyMinutes,
  minMargin,
  canEdit,
}: {
  supplierId: number;
  isActive: boolean;
  syncFrequencyMinutes: number;
  minMargin: number;
  canEdit: boolean;
}) {
  const [active, setActive] = useState(isActive);
  const [freq, setFreq] = useState(syncFrequencyMinutes);
  const [margin, setMargin] = useState(minMargin);
  const [pending, start] = useTransition();
  const p = (k: string) => `s${supplierId}-${k}`;

  return (
    <form
      className="grid gap-4 sm:grid-cols-3"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const a = await updateSupplierSettingsAction({ supplierId, isActive: active, syncFrequencyMinutes: freq });
          const b = a.ok ? await updateMinMarginAction(margin) : a;
          if (a.ok && b.ok) toast.success("Paramètres enregistrés");
          else toast.error(!a.ok ? a.error : !b.ok ? b.error : "Erreur");
        });
      }}
    >
      <fieldset disabled={!canEdit || pending} className="contents">
        <div className="flex items-center gap-2 sm:col-span-3">
          <Switch id={p("active")} checked={active} onCheckedChange={setActive} />
          <Label htmlFor={p("active")}>Fournisseur actif (synchronisé par le worker)</Label>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={p("freq")} className="text-xs">
            Synchronisation toutes les (min)
          </Label>
          <Input id={p("freq")} type="number" min={0} value={freq} onChange={(e) => setFreq(Number(e.target.value))} />
          <p className="text-[11px] text-muted-foreground">0 = désactivée ; 1440 = une fois par jour (1 seule requête catalogue)</p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={p("margin")} className="text-xs">
            Marge minimale (% du prix de vente)
          </Label>
          <Input id={p("margin")} type="number" min={0} max={90} step={0.5} value={margin} onChange={(e) => setMargin(Number(e.target.value))} />
          <p className="text-[11px] text-muted-foreground">Aucun prix suggéré sous coût d’achat + cette marge</p>
        </div>
        <div className="flex items-end">
          {canEdit ? (
            <Button type="submit" size="sm" disabled={pending}>
              {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
              Enregistrer
            </Button>
          ) : (
            <p className="text-xs text-muted-foreground">Réservé aux administrateurs.</p>
          )}
        </div>
      </fieldset>
    </form>
  );
}
