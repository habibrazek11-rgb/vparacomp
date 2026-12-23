import Link from "next/link";
import { Suspense } from "react";
import { SITE } from "@/lib/site";
import { AccountMenu, AccountMenuSkeleton } from "./account-menu";
import { Logo } from "./logo";
import { MobileNav } from "./mobile-nav";
import { NavMenu, NavMenuStatic } from "./nav-menu";
import { SearchBox } from "./search-box";

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-40 border-b bg-background/85 backdrop-blur-md supports-[backdrop-filter]:bg-background/70">
      <div className="container-page flex h-16 items-center gap-3">
        <Suspense fallback={<span className="size-8 lg:hidden" aria-hidden />}>
          <MobileNav siteName={SITE.name} />
        </Suspense>
        <Link href="/" className="flex shrink-0 items-center" aria-label={`${SITE.name} — accueil`}>
          <Logo />
        </Link>
        <Suspense fallback={<NavMenuStatic />}>
          <NavMenu />
        </Suspense>
        <SearchBox className="ms-auto hidden w-full max-w-sm md:block" />
        <div className="ms-auto md:ms-0">
          <Suspense fallback={<AccountMenuSkeleton />}>
            <AccountMenu />
          </Suspense>
        </div>
      </div>
      <div className="container-page pb-3 md:hidden">
        <SearchBox />
      </div>
    </header>
  );
}
