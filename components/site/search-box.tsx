"use client";

import { Barcode, Loader2, Search, Tag } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { formatTnd } from "@/lib/money";
import { cn } from "@/lib/utils";

type Suggestion = {
  products: { slug: string; name: string; image_url: string | null; min_price_millimes: number | null; offer_count: number }[];
  brands: { slug: string; name: string; product_count: number }[];
};

export function SearchBox({ className, autoFocus, defaultValue = "" }: { className?: string; autoFocus?: boolean; defaultValue?: string }) {
  const router = useRouter();
  const [q, setQ] = useState(defaultValue);
  const [data, setData] = useState<Suggestion | null>(null);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [active, setActive] = useState(-1);
  const listId = useId();
  const boxRef = useRef<HTMLDivElement>(null);
  const isBarcode = /^\s*\d{8,14}\s*$/.test(q);

  useEffect(() => {
    const term = q.trim();
    // Short queries keep the previous result but the panel is hidden (see showPanel).
    if (term.length < 2) return;
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(term)}`, { signal: ctrl.signal });
        if (res.ok) {
          setData((await res.json()) as Suggestion);
          setActive(-1);
        }
      } catch {
        /* aborted or offline */
      } finally {
        setLoading(false);
      }
    }, 180);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [q]);

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  const items = [
    ...(data?.brands ?? []).map((b) => ({ href: `/marques/${b.slug}`, key: `b-${b.slug}` })),
    ...(data?.products ?? []).map((p) => ({ href: `/produit/${p.slug}`, key: `p-${p.slug}` })),
  ];

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (active >= 0 && items[active]) {
      router.push(items[active].href);
    } else if (q.trim()) {
      router.push(`/recherche?q=${encodeURIComponent(q.trim())}`);
    }
    setOpen(false);
  };

  const showPanel = open && q.trim().length >= 2 && data !== null;

  return (
    <div ref={boxRef} className={cn("relative", className)}>
      <form role="search" onSubmit={submit}>
        <label htmlFor={`${listId}-input`} className="sr-only">
          Rechercher un produit
        </label>
        <div className="flex h-10 items-center gap-2 rounded-full border bg-card px-3.5 shadow-xs transition-colors focus-within:border-primary/50 focus-within:ring-3 focus-within:ring-ring/20">
          {isBarcode ? <Barcode className="size-4 text-primary" aria-hidden /> : <Search className="size-4 text-muted-foreground" aria-hidden />}
          <input
            id={`${listId}-input`}
            type="search"
            value={q}
            autoFocus={autoFocus}
            autoComplete="off"
            enterKeyHint="search"
            placeholder="Produit, marque ou code-barres"
            className="h-full min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
            onChange={(e) => {
              setQ(e.target.value);
              setOpen(true);
            }}
            onFocus={() => setOpen(true)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setActive((a) => Math.min(items.length - 1, a + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActive((a) => Math.max(-1, a - 1));
              } else if (e.key === "Escape") setOpen(false);
            }}
            role="combobox"
            aria-expanded={showPanel}
            aria-controls={listId}
            aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
          />
          {loading ? <Loader2 className="size-4 animate-spin text-muted-foreground" aria-hidden /> : null}
        </div>
      </form>
      {showPanel ? (
        <div id={listId} role="listbox" className="fade-in absolute inset-x-0 top-12 z-50 overflow-hidden rounded-xl border bg-popover shadow-lg">
          {items.length === 0 ? (
            <div className="px-4 py-6 text-center text-sm text-muted-foreground">
              Aucun résultat pour « {q} ».{" "}
              <Link href={`/recherche?q=${encodeURIComponent(q)}`} className="font-medium text-primary hover:underline" onClick={() => setOpen(false)}>
                Recherche approfondie
              </Link>
            </div>
          ) : (
            <ul className="max-h-[60vh] overflow-y-auto py-1">
              {data!.brands.map((b, i) => (
                <li key={b.slug} id={`${listId}-${i}`} role="option" aria-selected={active === i}>
                  <Link
                    href={`/marques/${b.slug}`}
                    onClick={() => setOpen(false)}
                    className={cn("flex items-center gap-3 px-4 py-2 text-sm hover:bg-muted", active === i && "bg-muted")}
                  >
                    <Tag className="size-4 text-muted-foreground" aria-hidden />
                    <span className="font-medium">{b.name}</span>
                    <span className="ms-auto text-xs text-muted-foreground">{b.product_count} produits</span>
                  </Link>
                </li>
              ))}
              {data!.products.map((p, j) => {
                const i = j + data!.brands.length;
                return (
                  <li key={p.slug} id={`${listId}-${i}`} role="option" aria-selected={active === i}>
                    <Link
                      href={`/produit/${p.slug}`}
                      onClick={() => setOpen(false)}
                      className={cn("flex items-center gap-3 px-4 py-2 hover:bg-muted", active === i && "bg-muted")}
                    >
                      <span className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-md border bg-white">
                        {p.image_url ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={p.image_url} alt="" className="h-full w-full object-contain p-0.5" loading="lazy" referrerPolicy="no-referrer" />
                        ) : null}
                      </span>
                      <span className="line-clamp-2 flex-1 text-sm">{p.name}</span>
                      <span className="shrink-0 text-end">
                        <span className="block text-sm font-semibold tabular">{formatTnd(p.min_price_millimes)}</span>
                        <span className="block text-[11px] text-muted-foreground">{p.offer_count} offre{p.offer_count > 1 ? "s" : ""}</span>
                      </span>
                    </Link>
                  </li>
                );
              })}
              <li className="border-t">
                <Link
                  href={`/recherche?q=${encodeURIComponent(q.trim())}`}
                  onClick={() => setOpen(false)}
                  className="block px-4 py-2.5 text-sm font-medium text-primary hover:bg-muted"
                >
                  Voir tous les résultats pour « {q.trim()} »
                </Link>
              </li>
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}
