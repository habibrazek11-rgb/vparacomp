"use client";

import { Loader2, Pencil, Plus } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { ActionResult } from "@/lib/actions/admin";
import { createLineAction, mergeLineAction, saveLineTermsAction, setProductLineAction, updateLineAction } from "@/lib/actions/lines";

const str = (v: number | null | undefined) => (v === null || v === undefined ? "" : String(v).replace(".", ","));

function useAction() {
  const [pending, start] = useTransition();
  const exec = (fn: () => Promise<ActionResult>, after?: () => void) =>
    start(async () => {
      const r = await fn();
      if (r.ok) {
        toast.success(r.message ?? "Enregistré");
        after?.();
      } else toast.error(r.error, { duration: 10_000 });
    });
  return { pending, exec };
}

export type LineTermsValue = {
  id: number;
  discount_percent: number | null;
  promo_buy_qty: number | null;
  promo_free_qty: number | null;
  starts_on: string | null;
  ends_on: string | null;
  depot: string | null;
  note: string | null;
};

/**
 * Add or edit the purchase conditions of a range (or of a whole brand): discount,
 * free goods N+M, validity period and depot. Shows how many products they cover.
 */
export function LineTermsEditor({
  brandId,
  lineId,
  target,
  productCount,
  value,
}: {
  brandId: number;
  lineId: number | null;
  target: string;
  productCount: number;
  value?: LineTermsValue;
}) {
  const [open, setOpen] = useState(false);
  const [discount, setDiscount] = useState(str(value?.discount_percent));
  const [buy, setBuy] = useState(str(value?.promo_buy_qty));
  const [free, setFree] = useState(str(value?.promo_free_qty));
  const [starts, setStarts] = useState(value?.starts_on ?? new Date().toISOString().slice(0, 10));
  const [ends, setEnds] = useState(value?.ends_on ?? "");
  const [depot, setDepot] = useState(value?.depot ?? "");
  const [note, setNote] = useState(value?.note ?? "");
  const { pending, exec } = useAction();
  const field = "h-8 text-xs tabular";
  const fid = `${lineId ?? "brand"}-${value?.id ?? "new"}`;

  const d = discount.trim() ? Number(discount.replace(",", ".")) : null;
  const b = buy.trim() ? Number(buy) : null;
  const f = free.trim() ? Number(free) : null;
  // Same formula as the cost: (1 − remise) × N / (N + M).
  const factor = (1 - (d !== null && Number.isFinite(d) ? d : 0) / 100) * (b && f && b > 0 && f > 0 ? b / (b + f) : 1);
  const effective = Math.round((1 - factor) * 1000) / 10;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        {value ? (
          <Button type="button" variant="ghost" size="sm" className="h-7 px-1.5 text-xs" title="Modifier">
            <Pencil className="size-3.5" aria-hidden />
            <span className="sr-only">Modifier</span>
          </Button>
        ) : (
          <Button type="button" variant="outline" size="sm" className="h-7 gap-1 text-xs">
            <Plus className="size-3.5" aria-hidden /> Conditions
          </Button>
        )}
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 space-y-3">
        <div>
          <p className="text-sm font-medium">{target}</p>
          <p className="text-xs text-muted-foreground">
            S’applique à {productCount} produit(s), sauf ceux qui ont leurs propres conditions (« Négocier » dans Tarifs). Prix d’achat TTC : Santé Access.
          </p>
        </div>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (d !== null && d > 40 && !window.confirm(`Remise de ${d} % : c’est élevé. Confirmer ?`)) return;
            exec(
              () =>
                saveLineTermsAction({
                  id: value?.id,
                  brandId,
                  lineId,
                  discountPercent: discount,
                  promoBuy: buy,
                  promoFree: free,
                  startsOn: starts,
                  endsOn: ends,
                  depot: depot || null,
                  note: note || null,
                }),
              () => setOpen(false),
            );
          }}
        >
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label htmlFor={`d-${fid}`} className="text-xs">
                Remise d’achat (%)
              </Label>
              <Input id={`d-${fid}`} value={discount} onChange={(e) => setDiscount(e.target.value)} inputMode="decimal" placeholder="ex. 10" className={field} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Promo N + M gratuits</Label>
              <div className="flex items-center gap-1">
                <Input value={buy} onChange={(e) => setBuy(e.target.value)} inputMode="numeric" aria-label="N achetés" placeholder="N" className={field} />
                <span className="text-sm">+</span>
                <Input value={free} onChange={(e) => setFree(e.target.value)} inputMode="numeric" aria-label="M gratuits" placeholder="M" className={field} />
              </div>
            </div>
            <div className="space-y-1">
              <Label htmlFor={`s-${fid}`} className="text-xs">
                Du
              </Label>
              <Input id={`s-${fid}`} type="date" value={starts} onChange={(e) => setStarts(e.target.value)} className={field} />
            </div>
            <div className="space-y-1">
              <Label htmlFor={`e-${fid}`} className="text-xs">
                Au (vide = sans fin)
              </Label>
              <Input id={`e-${fid}`} type="date" value={ends} onChange={(e) => setEnds(e.target.value)} className={field} />
            </div>
            <div className="col-span-2 space-y-1">
              <Label htmlFor={`dp-${fid}`} className="text-xs">
                Dépôt / fournisseur
              </Label>
              <Input id={`dp-${fid}`} value={depot} onChange={(e) => setDepot(e.target.value)} maxLength={120} placeholder="ex. Santé Access, dépôt Sfax…" className="h-8 text-xs" />
            </div>
            <div className="col-span-2 space-y-1">
              <Label htmlFor={`n-${fid}`} className="text-xs">
                Note
              </Label>
              <Input id={`n-${fid}`} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="ex. accord délégué, commande min. 24 pièces" className="h-8 text-xs" />
            </div>
          </div>
          <p className="rounded-lg bg-secondary/60 p-2 text-xs">
            Réduction totale sur le prix d’achat : <strong className="tabular">{Number.isFinite(effective) ? `${String(effective).replace(".", ",")} %` : "—"}</strong>
          </p>
          <div className="flex justify-end">
            <Button type="submit" size="sm" className="h-8" disabled={pending}>
              {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
              Enregistrer
            </Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  );
}

/** Create a range, or rename one and change the words that identify it in titles. */
export function LineEditor({ brandId, line }: { brandId: number; line?: { id: number; name: string; keywords: string[] } }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(line?.name ?? "");
  const [keywords, setKeywords] = useState(line?.keywords.join(", ") ?? "");
  const { pending, exec } = useAction();
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        {line ? (
          <Button type="button" variant="ghost" size="sm" className="h-7 px-1.5 text-xs" title="Renommer, mots-clés">
            <Pencil className="size-3.5" aria-hidden />
            <span className="sr-only">Modifier la gamme</span>
          </Button>
        ) : (
          <Button type="button" variant="outline" size="sm" className="h-8 gap-1">
            <Plus className="size-4" aria-hidden /> Nouvelle gamme
          </Button>
        )}
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 space-y-3">
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            const input = { name, keywords };
            exec(() => (line ? updateLineAction(line.id, input) : createLineAction(brandId, input)), () => setOpen(false));
          }}
        >
          <div className="space-y-1">
            <Label htmlFor={`ln-${line?.id ?? "new"}`} className="text-xs">
              Nom de la gamme
            </Label>
            <Input id={`ln-${line?.id ?? "new"}`} value={name} onChange={(e) => setName(e.target.value)} maxLength={120} placeholder="ex. Topialyse" className="h-8 text-sm" />
          </div>
          <div className="space-y-1">
            <Label htmlFor={`lk-${line?.id ?? "new"}`} className="text-xs">
              Mots-clés dans les titres (séparés par des virgules)
            </Label>
            <Input id={`lk-${line?.id ?? "new"}`} value={keywords} onChange={(e) => setKeywords(e.target.value)} maxLength={500} placeholder="ex. topialyse, topialyse palpebral" className="h-8 text-sm" />
            <p className="text-[11px] text-muted-foreground">Un produit dont le titre contient un de ces mots entre dans la gamme. Vide = le nom.</p>
          </div>
          <div className="flex justify-end">
            <Button type="submit" size="sm" className="h-8" disabled={pending || name.trim().length < 2}>
              {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
              Enregistrer
            </Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  );
}

/** Choose the range of one product by hand ("Auto" gives it back to detection). */
export function ProductLineSelect({ productId, lineId, manual, lines }: { productId: number; lineId: number | null; manual: boolean; lines: { id: number; name: string }[] }) {
  const { pending, exec } = useAction();
  const current = manual ? (lineId === null ? "none" : String(lineId)) : "auto";
  return (
    <select
      aria-label="Gamme du produit"
      defaultValue={current}
      disabled={pending}
      onChange={(e) => exec(() => setProductLineAction(productId, e.target.value))}
      className="h-7 max-w-[10rem] rounded-md border bg-background px-1 text-xs"
    >
      <option value="auto">Auto{!manual && lineId !== null ? ` (${lines.find((l) => l.id === lineId)?.name ?? "?"})` : ""}</option>
      <option value="none">Sans gamme</option>
      {lines.map((l) => (
        <option key={l.id} value={l.id}>
          {l.name}
        </option>
      ))}
    </select>
  );
}

/** Merge a range into another of the same brand. */
export function MergeLineSelect({ line, others }: { line: { id: number; name: string }; others: { id: number; name: string }[] }) {
  const { pending, exec } = useAction();
  if (!others.length) return null;
  return (
    <select
      aria-label={`Fusionner ${line.name} dans une autre gamme`}
      value=""
      disabled={pending}
      onChange={(e) => {
        const target = others.find((o) => String(o.id) === e.target.value);
        if (!target) return;
        if (!window.confirm(`Fusionner « ${line.name} » dans « ${target.name} » ? Ses produits, mots-clés et conditions passent dans « ${target.name} ».`)) return;
        exec(() => mergeLineAction(line.id, target.id));
      }}
      className="h-7 max-w-[8rem] rounded-md border bg-background px-1 text-xs text-muted-foreground"
    >
      <option value="">Fusionner dans…</option>
      {others.map((o) => (
        <option key={o.id} value={o.id}>
          {o.name}
        </option>
      ))}
    </select>
  );
}
