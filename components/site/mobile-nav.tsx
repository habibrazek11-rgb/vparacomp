"use client";

import { Bell, Heart, Menu } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { NAV_LINKS } from "./nav-links";
import { SearchBox } from "./search-box";

export function MobileNav({ siteName }: { siteName: string }) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button variant="ghost" size="icon" className="lg:hidden" aria-label="Ouvrir le menu">
          <Menu className="size-5" />
        </Button>
      </SheetTrigger>
      <SheetContent side="left" className="w-[85vw] max-w-sm p-0">
        <SheetHeader className="border-b px-5 py-4">
          <SheetTitle className="text-start">{siteName}</SheetTitle>
        </SheetHeader>
        <div className="p-4">
          <SearchBox />
        </div>
        <nav aria-label="Navigation mobile" className="flex flex-col px-2 pb-6" onClick={() => setOpen(false)}>
          {[...NAV_LINKS, { href: "/favoris", label: "Favoris" }, { href: "/alertes", label: "Alertes prix" }].map((l) => (
            <Link
              key={l.href}
              href={l.href}
              className={cn(
                "flex items-center gap-3 rounded-lg px-3 py-2.5 text-[15px] font-medium hover:bg-muted",
                pathname.startsWith(l.href) && "bg-accent text-accent-foreground",
              )}
            >
              {l.href === "/favoris" ? <Heart className="size-4" /> : l.href === "/alertes" ? <Bell className="size-4" /> : null}
              {l.label}
            </Link>
          ))}
        </nav>
      </SheetContent>
    </Sheet>
  );
}
