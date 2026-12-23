"use client";

import { Loader2 } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { setTargetMarginAction, type MarginScope } from "@/lib/actions/margins";
import { cn } from "@/lib/utils";

export const MARGIN_PRESETS = [15, 20, 25, 30];

const fmt = (n: number) => `${String(Math.round(n * 10) / 10).replace(".", ",")} %`;

/**
 * Target margin of a product, range, brand or the default: presets 15 / 20 / 25 / 30 %,
 * any other value, or "hériter" to fall back to the next level.
 */
export function MarginPicker({
  scope,
  value,
  effective,
  source,
  compact = false,
}: {
  scope: MarginScope;
  /** Value set at this level (null = inherited). */
  value: number | null;
  /** Margin in effect, and where it comes from, when inherited. */
  effective: number;
  source?: string;
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [custom, setCustom] = useState("");
  const [pending, start] = useTransition();
  const save = (m: number | null) =>
    start(async () => {
      const r = await setTargetMarginAction(scope, m);
      if (r.ok) {
        toast.success(r.message ?? "Enregistré");
        setOpen(false);
        setCustom("");
      } else toast.error(r.error);
    });
  const customValue = custom.trim() ? Number(custom.replace(",", ".")) : null;
  const inherited = value === null;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            "inline-flex items-center gap-1 rounded-md border px-1.5 tabular hover:border-primary/60",
            compact ? "h-6 text-[11px]" : "h-7 text-xs",
            inherited ? "border-dashed text-muted-foreground" : "border-primary/40 bg-primary/10 font-semibold text-primary",
          )}
          title={inherited ? `Marge cible ${fmt(effective)} (${source ?? "héritée"}) : cliquer pour la changer` : "Marge cible : cliquer pour la changer"}
        >
          {pending ? <Loader2 className="size-3 animate-spin" aria-hidden /> : null}
          {fmt(value ?? effective)}
          {inherited && source ? <span className="font-normal">· {source}</span> : null}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64 space-y-2">
        <p className="text-xs text-muted-foreground">Marge cible (part du prix de vente). Le prix proposé ne descend jamais en dessous.</p>
        <div className="grid grid-cols-4 gap-1">
          {MARGIN_PRESETS.map((m) => (
            <Button key={m} type="button" size="sm" variant={value === m ? "default" : "outline"} className="h-8 px-0" disabled={pending} onClick={() => save(m)}>
              {m} %
            </Button>
          ))}
        </div>
        <form
          className="flex gap-1"
          onSubmit={(e) => {
            e.preventDefault();
            if (customValue === null || !Number.isFinite(customValue)) return toast.error("Indiquez une marge, ex. 22,5");
            save(customValue);
          }}
        >
          <Input value={custom} onChange={(e) => setCustom(e.target.value)} inputMode="decimal" placeholder="Autre, ex. 22,5" aria-label="Autre marge" className="h-8 text-xs" />
          <Button type="submit" size="sm" variant="secondary" className="h-8" disabled={pending}>
            OK
          </Button>
        </form>
        {scope.kind !== "default" && !inherited ? (
          <Button type="button" variant="ghost" size="sm" className="h-7 w-full text-xs" disabled={pending} onClick={() => save(null)}>
            Retirer (utiliser la marge {scope.kind === "product" ? "de la gamme ou de la marque" : scope.kind === "line" ? "de la marque" : "par défaut"})
          </Button>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
