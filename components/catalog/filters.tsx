"use client";

import { Loader2, SlidersHorizontal, X } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";

type Option = { value: string; label: string; count?: number };

export interface FacetOptions {
  brands: Option[];
  categories: Option[];
  merchants: Option[];
}

const SORT_LABELS: Record<string, string> = {
  relevance: "Pertinence",
  offers: "Les plus comparés",
  price_asc: "Prix croissant",
  price_desc: "Prix décroissant",
  discount: "Meilleures remises",
  recent: "Mis à jour récemment",
  name: "Nom (A → Z)",
};

const ALL = "__all__";

function useUrlState() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, start] = useTransition();
  const set = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v === null || v === "" || v === ALL) next.delete(k);
      else next.set(k, v);
    }
    next.delete("page");
    const qs = next.toString();
    start(() => router.push(qs ? `${pathname}?${qs}` : pathname, { scroll: false }));
  };
  return { params, set, pending };
}

/** Sort select shown above the results. */
export function SortSelect({ allowRelevance }: { allowRelevance: boolean }) {
  const { params, set, pending } = useUrlState();
  const current = params.get("sort") ?? (allowRelevance ? "relevance" : "offers");
  return (
    <div className="flex items-center gap-2">
      {pending ? <Loader2 className="size-4 animate-spin text-muted-foreground" aria-label="Chargement" /> : null}
      <Label htmlFor="sort" className="sr-only">
        Trier par
      </Label>
      <Select value={current} onValueChange={(v) => set({ sort: v })}>
        <SelectTrigger id="sort" className="h-9 w-[200px] bg-card">
          <SelectValue />
        </SelectTrigger>
        <SelectContent align="end">
          {Object.entries(SORT_LABELS)
            .filter(([k]) => allowRelevance || k !== "relevance")
            .map(([k, label]) => (
              <SelectItem key={k} value={k}>
                {label}
              </SelectItem>
            ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/** Filter panel: sidebar on desktop, sheet on mobile. `fixed` hides facets imposed by the page. */
export function CatalogFilters({ options, fixed = [] }: { options: FacetOptions; fixed?: ("brand" | "category" | "merchant")[] }) {
  const [open, setOpen] = useState(false);
  const { params } = useUrlState();
  const active = ["brand", "category", "merchant", "min", "max", "stock", "promo"].filter((k) => params.get(k) && !fixed.includes(k as "brand")).length;
  return (
    <>
      <aside className="hidden w-60 shrink-0 lg:block" aria-label="Filtres">
        <div className="sticky top-20">
          <FilterFields options={options} fixed={fixed} />
        </div>
      </aside>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger asChild>
          <Button variant="outline" size="sm" className="h-9 lg:hidden">
            <SlidersHorizontal className="size-4" aria-hidden /> Filtres{active ? ` (${active})` : ""}
          </Button>
        </SheetTrigger>
        <SheetContent side="left" className="w-[88vw] max-w-sm overflow-y-auto">
          <SheetHeader>
            <SheetTitle>Filtres</SheetTitle>
          </SheetHeader>
          <div className="px-4 pb-6">
            <FilterFields options={options} fixed={fixed} />
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}

function FilterFields({ options, fixed }: { options: FacetOptions; fixed: string[] }) {
  const { params, set } = useUrlState();
  const [min, setMin] = useState(params.get("min") ?? "");
  const [max, setMax] = useState(params.get("max") ?? "");
  const hasAny = ["brand", "category", "merchant", "min", "max", "stock", "promo"].some((k) => params.get(k) && !fixed.includes(k));

  return (
    <div className="space-y-5">
      <div className="space-y-3">
        <CheckRow id="f-stock" label="En stock uniquement" checked={params.get("stock") === "1"} onChange={(c) => set({ stock: c ? "1" : null })} />
        <CheckRow id="f-promo" label="En promotion" checked={params.get("promo") === "1"} onChange={(c) => set({ promo: c ? "1" : null })} />
      </div>

      {!fixed.includes("category") && options.categories.length ? (
        <FacetSelect id="f-category" label="Catégorie" value={params.get("category")} options={options.categories} onChange={(v) => set({ category: v })} />
      ) : null}
      {!fixed.includes("brand") && options.brands.length ? (
        <FacetSelect id="f-brand" label="Marque" value={params.get("brand")} options={options.brands} onChange={(v) => set({ brand: v })} />
      ) : null}
      {!fixed.includes("merchant") && options.merchants.length ? (
        <FacetSelect id="f-merchant" label="Parapharmacie" value={params.get("merchant")} options={options.merchants} onChange={(v) => set({ merchant: v })} />
      ) : null}

      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          set({ min: min.trim() || null, max: max.trim() || null });
        }}
      >
        <span className="text-sm font-medium">Prix (DT)</span>
        <div className="flex items-center gap-2">
          <Input inputMode="decimal" placeholder="Min" aria-label="Prix minimum" value={min} onChange={(e) => setMin(e.target.value)} className="h-9 bg-card" />
          <span className="text-muted-foreground" aria-hidden>
            –
          </span>
          <Input inputMode="decimal" placeholder="Max" aria-label="Prix maximum" value={max} onChange={(e) => setMax(e.target.value)} className="h-9 bg-card" />
        </div>
        <Button type="submit" variant="secondary" size="sm" className="w-full">
          Appliquer
        </Button>
      </form>

      {hasAny ? (
        <Button
          variant="ghost"
          size="sm"
          className="w-full text-muted-foreground"
          onClick={() => {
            setMin("");
            setMax("");
            // Fixed facets come from the path (e.g. /marques/x), not the query string.
            set({ brand: null, category: null, merchant: null, min: null, max: null, stock: null, promo: null });
          }}
        >
          <X className="size-4" aria-hidden /> Effacer les filtres
        </Button>
      ) : null}
    </div>
  );
}

function CheckRow({ id, label, checked, onChange }: { id: string; label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-center gap-2.5">
      <Checkbox id={id} checked={checked} onCheckedChange={(v) => onChange(v === true)} />
      <Label htmlFor={id} className="cursor-pointer text-sm font-normal">
        {label}
      </Label>
    </div>
  );
}

function FacetSelect({ id, label, value, options, onChange }: { id: string; label: string; value: string | null; options: Option[]; onChange: (v: string) => void }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="text-sm font-medium">
        {label}
      </Label>
      <Select value={value ?? ALL} onValueChange={onChange}>
        <SelectTrigger id={id} className="h-9 w-full bg-card">
          <SelectValue />
        </SelectTrigger>
        <SelectContent className="max-h-80">
          <SelectItem value={ALL}>Toutes</SelectItem>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
              {o.count !== undefined ? <span className="ms-auto ps-2 text-xs text-muted-foreground tabular">{o.count}</span> : null}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
