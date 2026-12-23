"use client";

import { Loader2 } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { updateSettingsAction } from "@/lib/actions/admin";

export interface SettingsValues {
  undercutPercent: number;
  roundingMillimes: number;
  raiseGapPercent: number;
  staleAfterHours: number;
  autoThreshold: number;
  reviewThreshold: number;
  schedulerEnabled: boolean;
}

export function SettingsForm({ initial, canEdit }: { initial: SettingsValues; canEdit: boolean }) {
  const [v, setV] = useState(initial);
  const [pending, start] = useTransition();
  const num = (k: keyof SettingsValues) => (e: React.ChangeEvent<HTMLInputElement>) => setV((s) => ({ ...s, [k]: Number(e.target.value) }));
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const r = await updateSettingsAction(v);
          if (r.ok) toast.success(r.message ?? "Enregistré");
          else toast.error(r.error);
        });
      }}
      className="space-y-8"
    >
      <fieldset disabled={!canEdit || pending} className="space-y-8">
        <Group title="Prix suggérés VeraPara" description="Utilisés uniquement pour les suggestions du tableau de bord. Aucun prix n’est modifié sur VeraPara.">
          <Field id="undercut" label="Écart cible sous le concurrent le moins cher (%)">
            <Input id="undercut" type="number" step="0.1" min={0} max={50} value={v.undercutPercent} onChange={num("undercutPercent")} />
          </Field>
          <Field id="rounding" label="Arrondi inférieur (millimes)" hint="100 = 0,100 DT ; 1000 = 1 DT">
            <Input id="rounding" type="number" min={1} max={10000} value={v.roundingMillimes} onChange={num("roundingMillimes")} />
          </Field>
          <Field id="raise" label="Signaler une marge possible au-delà de (%)" hint="VeraPara moins cher que le marché de plus de ce pourcentage">
            <Input id="raise" type="number" step="0.5" min={0} max={100} value={v.raiseGapPercent} onChange={num("raiseGapPercent")} />
          </Field>
        </Group>
        <Group title="Fraîcheur des prix">
          <Field id="stale" label="Prix « à confirmer » après (heures)" hint="Une offre non revérifiée depuis ce délai est signalée sur le site public">
            <Input id="stale" type="number" min={1} value={v.staleAfterHours} onChange={num("staleAfterHours")} />
          </Field>
        </Group>
        <Group title="Rapprochement des produits" description="Les conflits de contenance, SPF, teinte, quantité ou coffret empêchent toujours une fusion automatique.">
          <Field id="auto" label="Seuil de fusion automatique (0,80 – 1)">
            <Input id="auto" type="number" step="0.01" min={0.8} max={1} value={v.autoThreshold} onChange={num("autoThreshold")} />
          </Field>
          <Field id="review" label="Seuil de proposition à valider (0,50 – 0,99)">
            <Input id="review" type="number" step="0.01" min={0.5} max={0.99} value={v.reviewThreshold} onChange={num("reviewThreshold")} />
          </Field>
        </Group>
        <Group title="Planificateur">
          <div className="flex items-center gap-2 sm:col-span-2">
            <Switch id="scheduler" checked={v.schedulerEnabled} onCheckedChange={(c) => setV((s) => ({ ...s, schedulerEnabled: c }))} />
            <Label htmlFor="scheduler">Lancer automatiquement les synchronisations selon la fréquence de chaque marchand</Label>
          </div>
        </Group>
        {canEdit ? (
          <Button type="submit" disabled={pending}>
            {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
            Enregistrer les paramètres
          </Button>
        ) : (
          <p className="text-sm text-muted-foreground">Lecture seule : seul un administrateur peut modifier les paramètres.</p>
        )}
      </fieldset>
    </form>
  );
}

function Group({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="text-sm font-semibold">{title}</h2>
      {description ? <p className="mt-0.5 text-xs text-muted-foreground">{description}</p> : null}
      <div className="mt-3 grid gap-4 sm:grid-cols-2">{children}</div>
    </section>
  );
}

function Field({ id, label, hint, children }: { id: string; label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="text-xs">
        {label}
      </Label>
      {children}
      {hint ? <p className="text-[11px] text-muted-foreground">{hint}</p> : null}
    </div>
  );
}
