import type { SupplierRow } from "./parse";
import { fetchSanteAccessCatalogue, santeAccessConfigured, SANTEACCESS_BASE } from "./santeaccess";

/**
 * Wholesale suppliers (B2B portals). Seeded into `suppliers` by
 * `npm run db:migrate`. Their prices are private purchase prices: they are
 * only ever read by /admin pages and never by the public site.
 */
export interface SupplierConfig {
  slug: string;
  name: string;
  baseUrl: string;
  adapterKey: string;
}

export interface SupplierAdapter {
  key: string;
  source: string;
  configured(): boolean;
  /** Missing configuration, shown in the admin page. */
  configHint: string;
  fetchCatalogue(log: (msg: string) => void): Promise<SupplierRow[]>;
}

export const SUPPLIERS: SupplierConfig[] = [
  { slug: "santeaccess", name: "Santé Access", baseUrl: SANTEACCESS_BASE, adapterKey: "santeaccess" },
];

export const SUPPLIER_ADAPTERS: Record<string, SupplierAdapter> = {
  santeaccess: {
    key: "santeaccess",
    source: "Portail B2B b2b.santeaccess.tn (compte client VeraPara) — catalogue complet, prix pharmacien HT/TTC, promotions N+M",
    configured: santeAccessConfigured,
    configHint: "Définissez SANTEACCESS_LOGIN et SANTEACCESS_PASSWORD dans l’environnement du worker.",
    fetchCatalogue: fetchSanteAccessCatalogue,
  },
};

export function getSupplierAdapter(key: string): SupplierAdapter {
  const a = SUPPLIER_ADAPTERS[key];
  if (!a) throw new Error(`Aucun adaptateur fournisseur pour "${key}"`);
  return a;
}
