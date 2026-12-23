"use client";

import { Loader2, Pencil } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { savePurchaseTermsAction } from "@/lib/actions/pricing";
import { formatPercent, formatTnd, tndInputToMillimes } from "@/lib/money";
import { mergeTerms, netUnitCost, suggestWithCost, type PricingRules } from "@/lib/pricing";

export type TermsEditorProps = {
  productId: number;
  name: string;
  ownPrice: number;
  marketMin: number | null;
  rules: PricingRules;
  defaultMinMargin: number;
  /** Values used when a field is left empty: Santé Access, or the range's conditions in effect (discount, promo). */
  supplier: { ttc: number | null; discount?: number | null; promoBuy: number | null; promoFree: number | null; code: string | null };
  terms: { ttc: number | null; discount: number | null; promoBuy: number | null; promoFree: number | null; minMargin: number | null; note: string | null };
};

const num = (s: string) => {
  const t = s.trim().replace(",", ".");
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : NaN;
};
const str = (v: number | null) => (v === null || v === undefined ? "" : String(v).replace(".", ","));

/**
 * Edit the purchase conditions negotiated for one product. Empty fields keep
 * the Santé Access value (shown as placeholder). The net cost and the proposed
 * selling price are previewed while typing, with the same formulas as the server.
 */
export function PurchaseTermsEditor(p: TermsEditorProps) {
  const [open, setOpen] = useState(false);
  const [ttc, setTtc] = useState(p.terms.ttc !== null ? formatTnd(p.terms.ttc, { withUnit: false }) : "");
  const [discount, setDiscount] = useState(str(p.terms.discount));
  const [buy, setBuy] = useState(str(p.terms.promoBuy));
  const [free, setFree] = useState(str(p.terms.promoFree));
  const [margin, setMargin] = useState(str(p.terms.minMargin));
  const [note, setNote] = useState(p.terms.note ?? "");
  const [pending, start] = useTransition();

  const ttcM = ttc.trim() ? tndInputToMillimes(ttc) : null;
  const d = num(discount);
  const b = num(buy);
  const f = num(free);
  const m = num(margin);
  const invalid =
    (ttc.trim() !== "" && ttcM === null) ||
    [d, b, f, m].some((x) => Number.isNaN(x)) ||
    (d !== null && (d < 0 || d > 100)) ||
    (m !== null && (m < 0 || m > 90)) ||
    (b === null) !== (f === null) ||
    (b !== null && (!Number.isInteger(b) || b < 1)) ||
    (f !== null && (!Number.isInteger(f) || f < 0));

  const merged = mergeTerms(
    { priceTtcMillimes: p.supplier.ttc, discountPercent: p.supplier.discount ?? null, promoBuy: p.supplier.promoBuy, promoFree: p.supplier.promoFree },
    invalid ? null : { priceTtcMillimes: ttcM, discountPercent: d, promoBuy: b, promoFree: f },
  );
  const cost = netUnitCost(merged);
  const minMargin = (!invalid && m !== null ? m : null) ?? p.defaultMinMargin;
  const s = suggestWithCost(p.ownPrice, p.marketMin, cost, p.rules, minMargin);

  const save = (clear = false) =>
    start(async () => {
      const r = await savePurchaseTermsAction(
        clear
          ? { productId: p.productId, priceTtcMillimes: null, discountPercent: null, promoBuy: null, promoFree: null, minMarginPercent: null, note: null }
          : { productId: p.productId, priceTtcMillimes: ttcM, discountPercent: discount, promoBuy: buy, promoFree: free, minMarginPercent: margin, note: note || null },
      );
      if (r.ok) {
        toast.success(r.message ?? "Enregistré");
        setOpen(false);
      } else toast.error(r.error);
    });

  const hasTerms = Object.values(p.terms).some((v) => v !== null && v !== "");
  const field = "h-8 text-xs tabular";

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="ghost" size="sm" className="h-6 gap-1 px-1.5 text-[11px] text-primary">
          <Pencil className="size-3" aria-hidden /> Négocier
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 space-y-3">
        <div>
          <p className="line-clamp-2 text-sm font-medium">{p.name}</p>
          <p className="text-xs text-muted-foreground">Champ vide = valeur de la gamme ou de Santé Access{p.supplier.code ? ` (${p.supplier.code})` : ""}.</p>
        </div>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!invalid) save();
          }}
        >
          <div className="grid grid-cols-2 gap-2">
            <div className="col-span-2 space-y-1">
              <Label htmlFor={`ttc-${p.productId}`} className="text-xs">
                Prix d’achat TTC (DT)
              </Label>
              <Input id={`ttc-${p.productId}`} value={ttc} onChange={(e) => setTtc(e.target.value)} inputMode="decimal" placeholder={p.supplier.ttc !== null ? formatTnd(p.supplier.ttc, { withUnit: false }) : "ex. 24,500"} className={field} />
            </div>
            <div className="space-y-1">
              <Label htmlFor={`rem-${p.productId}`} className="text-xs">
                Remise d’achat (%)
              </Label>
              <Input id={`rem-${p.productId}`} value={discount} onChange={(e) => setDiscount(e.target.value)} inputMode="decimal" placeholder={str(p.supplier.discount ?? null) || "0"} className={field} />
            </div>
            <div className="space-y-1">
              <Label htmlFor={`mrg-${p.productId}`} className="text-xs">
                Marge cible (%)
              </Label>
              <Input id={`mrg-${p.productId}`} value={margin} onChange={(e) => setMargin(e.target.value)} inputMode="decimal" placeholder={str(p.defaultMinMargin)} className={field} />
            </div>
            <div className="col-span-2 space-y-1">
              <Label className="text-xs">Promotion d’achat : N achetés + M gratuits (M = 0 : aucune)</Label>
              <div className="flex items-center gap-1.5">
                <Input value={buy} onChange={(e) => setBuy(e.target.value)} inputMode="numeric" aria-label="N achetés" placeholder={str(p.supplier.promoBuy) || "N"} className={field} />
                <span className="text-sm">+</span>
                <Input value={free} onChange={(e) => setFree(e.target.value)} inputMode="numeric" aria-label="M gratuits" placeholder={str(p.supplier.promoFree) || "M"} className={field} />
              </div>
            </div>
            <div className="col-span-2 space-y-1">
              <Label htmlFor={`note-${p.productId}`} className="text-xs">
                Note (négociation)
              </Label>
              <Input id={`note-${p.productId}`} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="ex. accord labo jusqu’au 31/01" className="h-8 text-xs" />
            </div>
          </div>

          <dl className="grid grid-cols-2 gap-x-2 gap-y-1 rounded-lg bg-secondary/60 p-2 text-xs tabular">
            <dt className="text-muted-foreground">Coût net unitaire</dt>
            <dd className="text-end font-semibold">{invalid ? "—" : formatTnd(cost)}</dd>
            <dt className="text-muted-foreground">Marge au prix actuel</dt>
            <dd className={s.belowCost ? "text-end text-destructive" : "text-end"}>{formatPercent(s.marginPercent)}</dd>
            <dt className="text-muted-foreground">Prix proposé</dt>
            <dd className="text-end font-semibold text-primary">
              {formatTnd(s.suggestedMillimes)}
              {s.floorApplied ? " (plancher)" : ""}
            </dd>
            <dt className="text-muted-foreground">Marge au prix proposé</dt>
            <dd className="text-end">{formatPercent(s.suggestedMarginPercent)}</dd>
          </dl>

          <div className="flex items-center justify-between gap-2">
            {hasTerms ? (
              <Button type="button" variant="ghost" size="sm" className="h-8 text-xs" disabled={pending} onClick={() => save(true)}>
                Revenir à Santé Access
              </Button>
            ) : (
              <span />
            )}
            <Button type="submit" size="sm" className="h-8" disabled={pending || invalid}>
              {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
              Enregistrer
            </Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  );
}
