import { ChevronLeft, ChevronRight, type LucideIcon } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function AdminPageHeader({ title, description, actions }: { title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <h1 className="text-xl font-bold tracking-tight sm:text-2xl">{title}</h1>
        {description ? <p className="mt-1 max-w-3xl text-sm text-muted-foreground">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}

export function Panel({ title, description, actions, children, className }: { title?: string; description?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn("rounded-xl border bg-card", className)}>
      {title ? (
        <div className="flex flex-wrap items-start justify-between gap-2 border-b px-4 py-3">
          <div>
            <h2 className="text-sm font-semibold">{title}</h2>
            {description ? <p className="mt-0.5 text-xs text-muted-foreground">{description}</p> : null}
          </div>
          {actions}
        </div>
      ) : null}
      {children}
    </section>
  );
}

/** Stat tile: one number, its label and an optional context line (no chart). */
export function KpiTile({
  label,
  value,
  hint,
  icon: Icon,
  tone = "neutral",
  href,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  icon?: LucideIcon;
  tone?: "neutral" | "good" | "bad" | "warn";
  href?: string;
}) {
  const toneCls = { neutral: "text-muted-foreground", good: "text-primary", bad: "text-destructive", warn: "text-warning-foreground" }[tone];
  const body = (
    <>
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-muted-foreground">{label}</span>
        {Icon ? <Icon className={cn("size-4", toneCls)} aria-hidden /> : null}
      </div>
      <div className="mt-2 text-2xl font-bold tracking-tight tabular">{value}</div>
      {hint ? <div className="mt-1 text-xs text-muted-foreground">{hint}</div> : null}
    </>
  );
  const cls = "block rounded-xl border bg-card p-4";
  return href ? (
    <Link href={href} className={cn(cls, "transition-colors hover:border-primary/40")}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}

export function KpiSkeleton({ count = 4 }: { count?: number }) {
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-hidden>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="h-[104px] animate-pulse rounded-xl bg-muted" />
      ))}
    </div>
  );
}

export function TableSkeleton({ rows = 8 }: { rows?: number }) {
  return (
    <div className="space-y-2 p-4" aria-hidden>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="h-9 animate-pulse rounded bg-muted" />
      ))}
    </div>
  );
}

const POSITION = {
  cheapest: { label: "VeraPara moins cher", cls: "bg-primary/10 text-primary" },
  equal: { label: "Égalité", cls: "bg-secondary text-foreground" },
  beaten: { label: "Concurrent moins cher", cls: "bg-destructive/10 text-destructive" },
  alone: { label: "Sans concurrent", cls: "bg-secondary text-muted-foreground" },
} as const;

export function PositionBadge({ position }: { position: keyof typeof POSITION }) {
  const p = POSITION[position];
  return <span className={cn("inline-flex whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-medium", p.cls)}>{p.label}</span>;
}

export const STATUS_LABELS: Record<string, { label: string; cls: string }> = {
  queued: { label: "En attente", cls: "bg-secondary text-foreground" },
  running: { label: "En cours", cls: "bg-primary/10 text-primary" },
  paused: { label: "En pause", cls: "bg-warning/15 text-warning-foreground" },
  cancelled: { label: "Annulée", cls: "bg-secondary text-muted-foreground" },
  completed: { label: "Terminée", cls: "bg-primary/10 text-primary" },
  failed: { label: "Échec", cls: "bg-destructive/10 text-destructive" },
  ok: { label: "Opérationnel", cls: "bg-primary/10 text-primary" },
  degraded: { label: "Dégradé", cls: "bg-warning/15 text-warning-foreground" },
  blocked: { label: "Bloqué", cls: "bg-destructive/10 text-destructive" },
  error: { label: "Erreur", cls: "bg-destructive/10 text-destructive" },
  unknown: { label: "Jamais synchronisé", cls: "bg-secondary text-muted-foreground" },
};

export function StatusBadge({ status }: { status: string }) {
  const s = STATUS_LABELS[status] ?? { label: status, cls: "bg-secondary" };
  return <span className={cn("inline-flex whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-medium", s.cls)}>{s.label}</span>;
}

/** Page numbers to show: first, last, and two around the current page, with gaps as null. */
export function pageWindow(page: number, pageCount: number, around = 2): (number | null)[] {
  const out: (number | null)[] = [];
  for (let p = 1; p <= pageCount; p++) {
    if (p === 1 || p === pageCount || Math.abs(p - page) <= around) out.push(p);
    else if (out[out.length - 1] !== null) out.push(null);
  }
  return out;
}

/** Link-based pager with numbered pages and a "go to page" box; keeps the current query string. */
export function LinkPager({ page, pageCount, basePath, sp }: { page: number; pageCount: number; basePath: string; sp: Record<string, string | string[] | undefined> }) {
  if (pageCount <= 1) return null;
  const kept = Object.entries(sp).filter(([k, v]) => typeof v === "string" && v && k !== "page") as [string, string][];
  const href = (p: number) => {
    const q = new URLSearchParams(kept);
    if (p > 1) q.set("page", String(p));
    const s = q.toString();
    return s ? `${basePath}?${s}` : basePath;
  };
  const cell = "inline-flex h-8 min-w-8 items-center justify-center gap-1 rounded-md border px-2 tabular";
  return (
    <nav className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-3 text-sm" aria-label="Pagination">
      <span className="text-muted-foreground tabular">
        Page {page} / {pageCount}
      </span>
      <div className="flex flex-wrap items-center gap-1">
        {page > 1 ? (
          <Link href={href(page - 1)} className={cn(cell, "hover:bg-accent")} aria-label="Page précédente">
            <ChevronLeft className="size-4" aria-hidden />
          </Link>
        ) : null}
        {pageWindow(page, pageCount).map((p, i) =>
          p === null ? (
            <span key={`gap-${i}`} className="px-1 text-muted-foreground">
              …
            </span>
          ) : (
            <Link
              key={p}
              href={href(p)}
              aria-current={p === page ? "page" : undefined}
              className={cn(cell, p === page ? "border-primary bg-primary font-semibold text-primary-foreground" : "hover:bg-accent")}
            >
              {p}
            </Link>
          ),
        )}
        {page < pageCount ? (
          <Link href={href(page + 1)} className={cn(cell, "hover:bg-accent")} aria-label="Page suivante">
            <ChevronRight className="size-4" aria-hidden />
          </Link>
        ) : null}
        <form method="get" action={basePath} className="ms-2 flex items-center gap-1">
          {kept.map(([k, v]) => (
            <input key={k} type="hidden" name={k} value={v} />
          ))}
          <label className="text-xs text-muted-foreground" htmlFor="pager-go">
            Aller à
          </label>
          <input id="pager-go" name="page" type="number" min={1} max={pageCount} defaultValue={page} className="h-8 w-16 rounded-md border bg-background px-2 text-sm tabular" />
        </form>
      </div>
    </nav>
  );
}

/** « Produits VeraPara » / « Tout le catalogue » switch, as a ?scope= link. */
export function ScopeTabs({ scope, basePath }: { scope: "verapara" | "all"; basePath: string }) {
  const tab = (value: "verapara" | "all", label: string) => (
    <Link
      href={value === "verapara" ? basePath : `${basePath}?scope=all`}
      aria-current={scope === value ? "page" : undefined}
      className={cn("rounded-md px-2.5 py-1 text-xs font-medium", scope === value ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-secondary")}
    >
      {label}
    </Link>
  );
  return (
    <div className="flex gap-1 rounded-lg border p-0.5">
      {tab("verapara", "Produits VeraPara")}
      {tab("all", "Tout le catalogue")}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="px-4 py-10 text-center text-sm text-muted-foreground">{children}</p>;
}
