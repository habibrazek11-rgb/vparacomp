import type { LucideIcon } from "lucide-react";
import { DatabaseZap, SearchX } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { explainDbError } from "@/lib/db/diagnose";

export function EmptyState({
  icon: Icon = SearchX,
  title,
  description,
  action,
}: {
  icon?: LucideIcon;
  title: string;
  description?: ReactNode;
  action?: { href: string; label: string };
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed bg-card px-6 py-14 text-center">
      <div className="mb-3 flex size-11 items-center justify-center rounded-full bg-accent">
        <Icon className="size-5 text-accent-foreground" aria-hidden />
      </div>
      <h3 className="text-base font-semibold">{title}</h3>
      {description ? <p className="mt-1 max-w-md text-sm text-muted-foreground">{description}</p> : null}
      {action ? (
        <Button asChild variant="outline" className="mt-4">
          <Link href={action.href}>{action.label}</Link>
        </Button>
      ) : null}
    </div>
  );
}

/** Shown when DATABASE_URL is missing or the database is unreachable. */
export function DatabaseUnavailable({ error }: { error?: string }) {
  return (
    <EmptyState
      icon={DatabaseZap}
      title="Données indisponibles"
      description={
        error
          ? (explainDbError(error) ?? "La base de données ne répond pas pour le moment. Réessayez dans quelques instants.")
          : "La base de données n’est pas configurée (DATABASE_URL). Consultez le README pour l’installation."
      }
    />
  );
}

export function PageHeader({ title, description, children }: { title: string; description?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-col gap-3 pb-6 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <h1 className="text-2xl font-bold tracking-tight sm:text-[1.7rem]">{title}</h1>
        {description ? <p className="mt-1 text-sm text-muted-foreground">{description}</p> : null}
      </div>
      {children}
    </div>
  );
}
