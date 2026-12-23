import { Bell, Heart, LayoutDashboard, LogOut, User } from "lucide-react";
import Link from "next/link";
import { logoutAction } from "@/lib/actions/auth";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { getCurrentUser, hasRole } from "@/lib/auth/session";
import { countUnseenAlerts } from "@/lib/queries/user";

export async function AccountMenu() {
  const user = await getCurrentUser().catch(() => null);
  const unseen = user ? await countUnseenAlerts(user.id).catch(() => 0) : 0;
  return (
    <div className="flex items-center gap-1">
      <Button asChild variant="ghost" size="icon" className="hidden sm:inline-flex" aria-label="Favoris">
        <Link href="/favoris">
          <Heart className="size-[18px]" />
        </Link>
      </Button>
      <Button asChild variant="ghost" size="icon" className="relative hidden sm:inline-flex" aria-label={unseen ? `Alertes prix (${unseen} atteinte${unseen > 1 ? "s" : ""})` : "Alertes prix"}>
        <Link href="/alertes">
          <Bell className="size-[18px]" />
          {unseen ? (
            <span className="absolute end-1 top-1 flex size-4 items-center justify-center rounded-full bg-primary text-[10px] font-bold text-primary-foreground tabular" aria-hidden>
              {unseen > 9 ? "9+" : unseen}
            </span>
          ) : null}
        </Link>
      </Button>
      {user ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm" className="ms-1 rounded-full">
              <User className="size-4" />
              <span className="hidden max-w-[8rem] truncate sm:inline">{user.name ?? user.email.split("@")[0]}</span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            <DropdownMenuLabel className="truncate text-xs font-normal text-muted-foreground">{user.email}</DropdownMenuLabel>
            <DropdownMenuSeparator />
            {hasRole(user, "analyst") ? (
              <DropdownMenuItem asChild>
                <Link href="/admin">
                  <LayoutDashboard className="size-4" /> Tableau de bord
                </Link>
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuItem asChild>
              <Link href="/favoris">
                <Heart className="size-4" /> Mes favoris
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link href="/alertes">
                <Bell className="size-4" /> Mes alertes
              </Link>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <form action={logoutAction}>
              <button type="submit" className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted">
                <LogOut className="size-4" /> Se déconnecter
              </button>
            </form>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <Button asChild size="sm" variant="outline" className="ms-1 rounded-full">
          <Link href="/connexion">Se connecter</Link>
        </Button>
      )}
    </div>
  );
}

export function AccountMenuSkeleton() {
  return <div className="h-8 w-28 animate-pulse rounded-full bg-muted" aria-hidden />;
}
