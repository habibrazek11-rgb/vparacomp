import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { AdminNav, AdminNavList } from "@/components/admin/nav";
import { Logo } from "@/components/site/logo";
import { getCurrentUser, hasRole } from "@/lib/auth/session";
import { getAdminCounts } from "@/lib/queries/admin";
import { safeQuery } from "@/lib/queries/safe";

export const metadata: Metadata = { title: { default: "Administration", template: "%s · Administration" }, robots: { index: false, follow: false } };

export default function AdminLayout({ children }: LayoutProps<"/admin">) {
  return (
    <div className="flex min-h-full flex-1 flex-col bg-secondary/30">
      <header className="sticky top-0 z-30 border-b bg-card/90 backdrop-blur">
        <div className="flex h-14 w-full items-center gap-3 px-4 lg:px-6">
          <Link href="/admin" className="flex items-center gap-2" aria-label="Tableau de bord">
            <Logo compact />
            <span className="rounded-md bg-primary/10 px-1.5 py-0.5 text-[11px] font-semibold text-primary">Espace VeraPara</span>
          </Link>
          <Link href="/" className="ms-auto inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
            <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden /> Site public
          </Link>
          <Suspense fallback={null}>
            <UserChip />
          </Suspense>
        </div>
      </header>
      <div className="flex w-full flex-1 flex-col gap-6 px-4 py-6 lg:flex-row lg:px-6">
        <aside className="lg:w-56 lg:shrink-0">
          <div className="lg:sticky lg:top-20">
            <Suspense fallback={<AdminNavList />}>
              <NavWithCounts />
            </Suspense>
          </div>
        </aside>
        <main id="contenu" className="min-w-0 flex-1">
          {children}
        </main>
      </div>
    </div>
  );
}

async function NavWithCounts() {
  const user = await getCurrentUser().catch(() => null);
  const counts = hasRole(user, "analyst") ? await safeQuery(() => getAdminCounts()) : null;
  return <AdminNav pendingReviews={counts?.ok ? counts.data.pending_reviews : undefined} />;
}

async function UserChip() {
  const user = await getCurrentUser().catch(() => null);
  if (!user) return null;
  return (
    <span className="hidden text-xs text-muted-foreground sm:inline">
      {user.email} · <span className="font-medium text-foreground">{user.role === "admin" ? "Administrateur" : "Analyste"}</span>
    </span>
  );
}
