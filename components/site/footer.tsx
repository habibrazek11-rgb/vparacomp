import Link from "next/link";
import { SITE } from "@/lib/site";
import { Logo } from "./logo";

export function SiteFooter() {
  return (
    <footer className="mt-16 border-t bg-card">
      <div className="container-page grid gap-8 py-10 sm:grid-cols-2 lg:grid-cols-4">
        <div className="space-y-3">
          <Logo />
          <p className="max-w-xs text-sm text-muted-foreground">
            {SITE.tagline}. Les prix sont relevés automatiquement sur les sites des marchands et peuvent évoluer.
          </p>
        </div>
        <FooterCol
          title="Explorer"
          links={[
            ["/produits", "Tous les produits"],
            ["/promotions", "Promotions"],
            ["/marques", "Marques"],
            ["/categories", "Catégories"],
          ]}
        />
        <FooterCol
          title="Comparer"
          links={[
            ["/marchands", "Parapharmacies"],
            ["/recherche", "Recherche par code-barres"],
            ["/alertes", "Alertes prix"],
            ["/favoris", "Favoris"],
          ]}
        />
        <div className="space-y-2 text-sm text-muted-foreground">
          <h2 className="text-sm font-semibold text-foreground">Transparence</h2>
          <p>Prix en dinars tunisiens (TTC). Les frais de livraison ne sont affichés que lorsqu’ils ont été vérifiés.</p>
          <p>Le prix affiché par le marchand fait foi lors de la commande.</p>
        </div>
      </div>
      <div className="border-t">
        <div className="container-page py-4 text-xs text-muted-foreground">© {SITE.name}</div>
      </div>
    </footer>
  );
}

function FooterCol({ title, links }: { title: string; links: [string, string][] }) {
  return (
    <div>
      <h2 className="mb-3 text-sm font-semibold">{title}</h2>
      <ul className="space-y-2 text-sm text-muted-foreground">
        {links.map(([href, label]) => (
          <li key={href}>
            <Link href={href} className="hover:text-foreground">
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
