"use client";

import { Check, Loader2 } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { applyOwnPriceAction, applyOwnPricesAction } from "@/lib/actions/pricing";
import { formatPercent, formatTnd, tndInputToMillimes } from "@/lib/money";
import { cn } from "@/lib/utils";
import { MARGIN_PRESETS } from "./margin-picker";

const LARGE_STEP = 0.5;

/** Editable price (prefilled with the suggestion) and a button that writes it to verapara.tn. */
export function PriceApplyForm({
  productId,
  name,
  currentMillimes,
  suggestedMillimes,
  costMillimes,
  targetMargin,
  roundingMillimes = 100,
}: {
  productId: number;
  name: string;
  currentMillimes: number;
  suggestedMillimes: number | null;
  costMillimes: number | null;
  /** Target margin of the product (%), to flag a price that leaves less. */
  targetMargin?: number;
  roundingMillimes?: number;
}) {
  const initial = suggestedMillimes ?? currentMillimes;
  const [value, setValue] = useState(formatTnd(initial, { withUnit: false }));
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const parsed = tndInputToMillimes(value);
  const belowCost = parsed !== null && costMillimes !== null && parsed < costMillimes;
  const unchanged = parsed === currentMillimes;
  // Same threshold as the server (lib/verapara/apply.ts): over ±50 % needs an explicit confirmation.
  const step = parsed !== null && currentMillimes > 0 ? (parsed - currentMillimes) / currentMillimes : 0;
  const largeStep = Math.abs(step) > LARGE_STEP;
  const stepLabel = `${step > 0 ? "+" : "−"}${Math.round(Math.abs(step) * 100)} %`;
  // Margin at the price typed: share of the selling price, like everywhere else.
  const margin = parsed !== null && parsed > 0 && costMillimes !== null ? ((parsed - costMillimes) / parsed) * 100 : null;
  const priceFor = (m: number) => {
    const step = Math.max(1, roundingMillimes);
    return Math.ceil(costMillimes! / (1 - m / 100) / step) * step;
  };

  return (
    <form
      className="flex flex-col items-end gap-1"
      onSubmit={(e) => {
        e.preventDefault();
        if (parsed === null) return toast.error("Prix invalide (exemple : 24,500).");
        const lines = [`Changer le prix sur verapara.tn ?`, "", name, `${formatTnd(currentMillimes)} → ${formatTnd(parsed)} (${stepLabel})`];
        if (largeStep) {
          lines.push(
            "",
            `⚠ Changement important (${stepLabel}).`,
            "Vérifiez que les produits des concurrents sont bien le même article (même contenance, pas un coffret).",
          );
          if (costMillimes === null) lines.push("Prix d’achat inconnu : la marge n’est pas vérifiée.");
        }
        if (!window.confirm(lines.join("\n"))) return;
        setError(null);
        start(async () => {
          const r = await applyOwnPriceAction({
            productId,
            priceMillimes: parsed,
            source: parsed === suggestedMillimes ? "suggestion" : "manual",
            confirmLargeStep: largeStep,
          });
          if (r.ok) toast.success(r.message ?? "Prix appliqué", { duration: 8_000 });
          else {
            setError(r.error);
            toast.error(r.error, { duration: 10_000 });
          }
        });
      }}
    >
      <div className="flex items-center gap-1">
        <Input
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setError(null);
          }}
          inputMode="decimal"
          aria-label={`Nouveau prix pour ${name}`}
          aria-invalid={parsed === null || belowCost}
          className="h-8 w-[5.5rem] text-end text-xs tabular"
        />
        <Button
          type="submit"
          size="sm"
          className="h-8 w-8 px-0"
          disabled={pending || parsed === null || unchanged || belowCost}
          title={belowCost ? "Sous le coût d’achat" : largeStep ? `Changement de ${stepLabel} : confirmation demandée` : "Appliquer sur verapara.tn"}
        >
          {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Check className="size-4" aria-hidden />}
          <span className="sr-only">Appliquer</span>
        </Button>
      </div>
      {margin !== null ? (
        <span
          className={cn(
            "text-[11px] tabular",
            margin <= 0 ? "font-semibold text-destructive" : targetMargin !== undefined && margin < targetMargin - 0.05 ? "font-medium text-warning-foreground" : "text-muted-foreground",
          )}
          title={targetMargin !== undefined ? `Marge cible ${formatPercent(targetMargin)}` : undefined}
        >
          marge {formatPercent(Math.round(margin * 10) / 10)}
        </span>
      ) : null}
      {costMillimes !== null && costMillimes > 0 ? (
        <span className="flex gap-0.5" aria-label="Prix pour une marge de">
          {MARGIN_PRESETS.map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => {
                setValue(formatTnd(priceFor(m), { withUnit: false }));
                setError(null);
              }}
              className={cn(
                "rounded border px-1 text-[10px] tabular hover:border-primary hover:text-primary",
                margin !== null && Math.abs(margin - m) < 0.6 ? "border-primary bg-primary/10 text-primary" : "text-muted-foreground",
              )}
              title={`Prix pour ${m} % de marge : ${formatTnd(priceFor(m))}`}
            >
              {m}
            </button>
          ))}
        </span>
      ) : null}
      {largeStep && !unchanged ? <span className="text-[11px] font-medium text-warning-foreground">{stepLabel} : à confirmer</span> : null}
      {error ? (
        <span role="alert" className="max-w-[12rem] text-end text-[11px] leading-snug whitespace-normal text-destructive">
          {error}
        </span>
      ) : null}
    </form>
  );
}

/** Apply every suggestion currently shown (one confirmation for the batch). */
export function BulkApplyButton({ items, label }: { items: { productId: number; priceMillimes: number }[]; label: string }) {
  const [pending, start] = useTransition();
  return (
    <Button
      type="button"
      size="sm"
      className="h-9"
      disabled={pending || items.length === 0}
      onClick={() => {
        if (!window.confirm(`Appliquer ${items.length} prix suggéré(s) sur verapara.tn ?\n\nChaque produit est vérifié séparément (coût d’achat, promotion en cours, prix modifié dans la boutique).`)) return;
        start(async () => {
          const r = await applyOwnPricesAction(items.map((i) => ({ ...i, source: "suggestion" as const })));
          if (r.ok) toast.success(r.message ?? "Prix appliqués", { duration: 10_000 });
          else toast.error(r.error, { duration: 10_000 });
        });
      }}
    >
      {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Check className="size-4" aria-hidden />}
      {label}
    </Button>
  );
}
