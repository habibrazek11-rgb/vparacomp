"use client";

import { BadgeDollarSign, Layers, Copy, GitCompareArrows, LayoutDashboard, PackageSearch, RefreshCw, Settings, Activity, Tags, Truck } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

export const ADMIN_LINKS = [
  { href: "/admin", label: "Vue d’ensemble", icon: LayoutDashboard, exact: true },
  { href: "/admin/tarifs", label: "Tarifs VeraPara", icon: BadgeDollarSign },
  { href: "/admin/gammes", label: "Gammes et remises", icon: Layers },
  { href: "/admin/suivi", label: "Suivi concurrents", icon: Activity },
  { href: "/admin/prix", label: "Prix vs marché", icon: Tags },
  { href: "/admin/fournisseurs", label: "Fournisseurs", icon: Truck },
  { href: "/admin/manquants", label: "Absents de VeraPara", icon: PackageSearch },
  { href: "/admin/correspondances", label: "Correspondances", icon: GitCompareArrows, badge: "reviews" as const },
  { href: "/admin/doublons", label: "Doublons", icon: Copy },
  { href: "/admin/scraping", label: "Synchronisation", icon: RefreshCw },
  { href: "/admin/parametres", label: "Paramètres", icon: Settings },
];

export function AdminNav({ pendingReviews }: { pendingReviews?: number }) {
  const pathname = usePathname();
  return <AdminNavList active={pathname} pendingReviews={pendingReviews} />;
}

export function AdminNavList({ active, pendingReviews }: { active?: string; pendingReviews?: number }) {
  return (
    <nav aria-label="Administration" className="flex gap-1 overflow-x-auto scrollbar-none lg:flex-col">
      {ADMIN_LINKS.map((l) => {
        const isActive = active ? (l.exact ? active === l.href : active.startsWith(l.href)) : false;
        return (
          <Link
            key={l.href}
            href={l.href}
            aria-current={isActive ? "page" : undefined}
            className={cn(
              "flex shrink-0 items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
              isActive ? "bg-accent text-accent-foreground" : "text-muted-foreground hover:bg-secondary hover:text-foreground",
            )}
          >
            <l.icon className="size-4" aria-hidden />
            {l.label}
            {l.badge && pendingReviews ? (
              <span className="ms-auto rounded-full bg-primary px-1.5 text-[11px] font-semibold text-primary-foreground tabular">{pendingReviews}</span>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}
