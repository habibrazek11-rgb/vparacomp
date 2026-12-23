"use client";

import { Loader2 } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { updateMerchantSettingsAction } from "@/lib/actions/admin";

export interface MerchantSettingsValues {
  merchantId: number;
  isActive: boolean;
  syncFrequencyMinutes: number;
  priceSyncFrequencyMinutes: number;
  requestDelayMs: number;
  maxConcurrency: number;
  shippingFee: string;
  freeShippingThreshold: string;
  shippingSource: string;
}

export function MerchantSettingsForm({ initial, canEdit }: { initial: MerchantSettingsValues; canEdit: boolean }) {
  const [v, setV] = useState(initial);
  const [pending, start] = useTransition();
  const set = <K extends keyof MerchantSettingsValues>(k: K, val: MerchantSettingsValues[K]) => setV((s) => ({ ...s, [k]: val }));
  const id = (k: string) => `m${initial.merchantId}-${k}`;

  return (
    <form
      className="grid gap-4 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const r = await updateMerchantSettingsAction(v);
          if (r.ok) toast.success(r.message ?? "Enregistré");
          else toast.error(r.error);
        });
      }}
    >
      <fieldset disabled={!canEdit || pending} className="contents">
        <div className="flex items-center gap-2 sm:col-span-2">
          <Switch id={id("active")} checked={v.isActive} onCheckedChange={(c) => set("isActive", c)} />
          <Label htmlFor={id("active")}>Marchand actif (synchronisé et affiché)</Label>
        </div>
        <Field id={id("full")} label="Synchronisation complète toutes les (min)" hint="0 = désactivée ; 1440 = une fois par jour">
          <Input id={id("full")} type="number" min={0} value={v.syncFrequencyMinutes} onChange={(e) => set("syncFrequencyMinutes", Number(e.target.value))} />
        </Field>
        <Field id={id("prices")} label="Mise à jour des prix toutes les (min)" hint="0 = désactivée">
          <Input id={id("prices")} type="number" min={0} value={v.priceSyncFrequencyMinutes} onChange={(e) => set("priceSyncFrequencyMinutes", Number(e.target.value))} />
        </Field>
        <Field id={id("delay")} label="Délai entre deux requêtes (ms)" hint="500 ms minimum ; le Crawl-delay du robots.txt est toujours respecté">
          <Input id={id("delay")} type="number" min={500} value={v.requestDelayMs} onChange={(e) => set("requestDelayMs", Number(e.target.value))} />
        </Field>
        <Field id={id("conc")} label="Requêtes simultanées" hint="1 à 4">
          <Input id={id("conc")} type="number" min={1} max={4} value={v.maxConcurrency} onChange={(e) => set("maxConcurrency", Number(e.target.value))} />
        </Field>
        <Field id={id("ship")} label="Frais de livraison vérifiés (DT)" hint="Laisser vide si non vérifiés : rien ne sera affiché">
          <Input id={id("ship")} inputMode="decimal" placeholder="ex. 7,000" value={v.shippingFee} onChange={(e) => set("shippingFee", e.target.value)} />
        </Field>
        <Field id={id("free")} label="Livraison offerte dès (DT)">
          <Input id={id("free")} inputMode="decimal" placeholder="ex. 150,000" value={v.freeShippingThreshold} onChange={(e) => set("freeShippingThreshold", e.target.value)} />
        </Field>
        <Field id={id("src")} label="Source de vérification" hint="Page consultée (URL des CGV, page livraison…)" wide>
          <Input id={id("src")} value={v.shippingSource} onChange={(e) => set("shippingSource", e.target.value)} />
        </Field>
        {canEdit ? (
          <div className="sm:col-span-2">
            <Button type="submit" size="sm" disabled={pending}>
              {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
              Enregistrer
            </Button>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground sm:col-span-2">Seul un administrateur peut modifier ces paramètres.</p>
        )}
      </fieldset>
    </form>
  );
}

function Field({ id, label, hint, wide, children }: { id: string; label: string; hint?: string; wide?: boolean; children: React.ReactNode }) {
  return (
    <div className={wide ? "space-y-1.5 sm:col-span-2" : "space-y-1.5"}>
      <Label htmlFor={id} className="text-xs">
        {label}
      </Label>
      {children}
      {hint ? <p className="text-[11px] text-muted-foreground">{hint}</p> : null}
    </div>
  );
}
