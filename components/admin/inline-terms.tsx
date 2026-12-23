"use client";

import { Loader2 } from "lucide-react";
import { useRef, useState, useTransition, type ReactNode } from "react";
import { toast } from "sonner";
import { savePurchaseTermsAction } from "@/lib/actions/pricing";
import { formatTnd, tndInputToMillimes } from "@/lib/money";
import { cn } from "@/lib/utils";

export type CurrentTerms = {
  ttc: number | null;
  discount: number | null;
  promoBuy: number | null;
  promoFree: number | null;
  minMargin: number | null;
  note: string | null;
};

type Field = "ttc" | "discount" | "promo";

const str = (v: number | null) => (v === null ? "" : String(v).replace(".", ","));

/**
 * A purchase-term cell of the pricing table, editable in place: click, type,
 * Enter to save (Escape to cancel). An empty value removes the negotiated
 * value for this field only, so the Santé Access value applies again.
 */
export function InlineTermCell({
  productId,
  field,
  terms,
  placeholder,
  children,
}: {
  productId: number;
  field: Field;
  terms: CurrentTerms;
  /** Santé Access value, shown as a hint while editing. */
  placeholder?: string;
  children: ReactNode;
}) {
  const [editing, setEditing] = useState(false);
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const [initial, setInitial] = useState("");
  const [pending, start] = useTransition();
  const formRef = useRef<HTMLFormElement>(null);

  const open = () => {
    const va = field === "ttc" ? (terms.ttc !== null ? formatTnd(terms.ttc, { withUnit: false }) : "") : field === "discount" ? str(terms.discount) : str(terms.promoBuy);
    const vb = field === "promo" ? str(terms.promoFree) : "";
    setA(va);
    setB(vb);
    setInitial(`${va}|${vb}`);
    setEditing(true);
  };

  const save = () => {
    if (`${a}|${b}` === initial) return setEditing(false);
    const next = {
      productId,
      priceTtcMillimes: terms.ttc,
      discountPercent: str(terms.discount),
      promoBuy: str(terms.promoBuy),
      promoFree: str(terms.promoFree),
      minMarginPercent: str(terms.minMargin),
      note: terms.note,
    };
    if (field === "ttc") {
      const v = a.trim() ? tndInputToMillimes(a) : null;
      if (a.trim() && v === null) return toast.error("Prix invalide (exemple : 32,796).");
      next.priceTtcMillimes = v;
    } else if (field === "discount") {
      next.discountPercent = a.trim();
    } else {
      // Accept "6+1" typed in the first box.
      const typed = a.match(/^\s*(\d+)\s*\+\s*(\d+)\s*$/);
      const n = typed ? typed[1] : a.trim();
      const m = typed ? typed[2] : b.trim();
      // "6" alone means 6+1, the usual free-goods formula.
      next.promoBuy = n;
      next.promoFree = n && !m ? "1" : m;
    }
    start(async () => {
      const r = await savePurchaseTermsAction(next);
      if (r.ok) {
        toast.success("Conditions d’achat enregistrées, prix proposé recalculé.");
        setEditing(false);
      } else toast.error(r.error);
    });
  };

  if (!editing) {
    return (
      <button
        type="button"
        onClick={open}
        title="Cliquer pour modifier (vide = valeur Santé Access)"
        className="-mx-1 -my-0.5 rounded px-1 py-0.5 text-end hover:bg-primary/10 hover:ring-1 hover:ring-primary/30 focus-visible:ring-2 focus-visible:ring-primary focus-visible:outline-none"
      >
        {children}
      </button>
    );
  }

  const input = "h-7 rounded-md border bg-background px-1.5 text-end text-xs tabular focus-visible:ring-2 focus-visible:ring-primary focus-visible:outline-none";
  return (
    <form
      ref={formRef}
      className="flex items-center justify-end gap-1"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") setEditing(false);
        // Two inputs and no submit button: the browser does not submit on Enter by itself.
        if (e.key === "Enter") {
          e.preventDefault();
          save();
        }
      }}
      onBlur={(e) => {
        // Save when focus leaves the whole cell (not when moving from N to M).
        if (!pending && !formRef.current?.contains(e.relatedTarget as Node | null)) save();
      }}
    >
      {field === "promo" ? (
        <>
          <input autoFocus value={a} onChange={(e) => setA(e.target.value)} aria-label="N achetés (ou 6+1)" placeholder="N" className={cn(input, "w-10")} />
          <span className="text-xs">+</span>
          <input value={b} onChange={(e) => setB(e.target.value)} inputMode="numeric" aria-label="M gratuits (0 = aucune promotion)" placeholder="M" className={cn(input, "w-9")} />
        </>
      ) : (
        <input
          autoFocus
          value={a}
          onChange={(e) => setA(e.target.value)}
          inputMode="decimal"
          aria-label={field === "ttc" ? "Prix d’achat TTC" : "Remise d’achat (%)"}
          placeholder={placeholder}
          className={cn(input, field === "ttc" ? "w-20" : "w-12")}
        />
      )}
      {pending ? <Loader2 className="size-3.5 animate-spin text-muted-foreground" aria-hidden /> : null}
    </form>
  );
}
