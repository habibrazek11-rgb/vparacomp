"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { NAV_LINKS } from "./nav-links";

export function NavMenu() {
  const pathname = usePathname();
  return (
    <nav aria-label="Navigation principale" className="hidden items-center gap-1 lg:flex">
      {NAV_LINKS.map((l) => {
        const active = pathname === l.href || pathname.startsWith(l.href + "/");
        return (
          <Link
            key={l.href}
            href={l.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "rounded-full px-3 py-1.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
              active && "bg-accent text-accent-foreground",
            )}
          >
            {l.label}
          </Link>
        );
      })}
    </nav>
  );
}

/** Prerendered fallback without the active-route highlight. */
export function NavMenuStatic() {
  return (
    <nav aria-label="Navigation principale" className="hidden items-center gap-1 lg:flex">
      {NAV_LINKS.map((l) => (
        <Link key={l.href} href={l.href} className="rounded-full px-3 py-1.5 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground">
          {l.label}
        </Link>
      ))}
    </nav>
  );
}
