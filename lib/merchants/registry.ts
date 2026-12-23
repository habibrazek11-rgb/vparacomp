/**
 * Static configuration of the supported merchants. This is seeded into the
 * `merchants` table by `npm run db:migrate`; runtime settings (frequency,
 * shipping, activation) are then edited from the admin dashboard.
 *
 * To add a store: add an entry here, implement (or reuse) an adapter in
 * lib/scraper/adapters and register it in lib/scraper/adapters/index.ts.
 */
export interface MerchantConfig {
  slug: string;
  name: string;
  baseUrl: string;
  allowedHosts: string[];
  platform: "prestashop" | "woocommerce" | "opencart" | "nextjs" | "custom";
  adapterKey: string;
  isOwnStore?: boolean;
  requestDelayMs: number;
  maxConcurrency: number;
  notes?: string;
}

export const MERCHANTS: MerchantConfig[] = [
  {
    slug: "verapara",
    name: "VeraPara",
    baseUrl: "https://verapara.tn",
    allowedHosts: ["verapara.tn", "www.verapara.tn"],
    platform: "nextjs",
    adapterKey: "verapara",
    isOwnStore: true,
    requestDelayMs: 1200,
    maxConcurrency: 2,
    notes:
      "API autorisée utilisée quand VERAPARA_API_URL / VERAPARA_API_KEY sont définis. Sinon, lecture des fiches produits publiques listées dans sitemap.xml (JSON-LD + données de page). /api est interdit aux robots anonymes par robots.txt ; codes-barres, marque et référence ne sont pas publiés sur les pages publiques.",
  },
  {
    slug: "pharma-shop",
    name: "Pharma-Shop",
    baseUrl: "https://pharma-shop.tn",
    allowedHosts: ["pharma-shop.tn", "www.pharma-shop.tn"],
    platform: "prestashop",
    adapterKey: "prestashop",
    requestDelayMs: 1500,
    maxConcurrency: 2,
  },
  {
    slug: "maparatunisie",
    name: "MaPara Tunisie",
    baseUrl: "https://www.maparatunisie.tn",
    allowedHosts: ["www.maparatunisie.tn", "maparatunisie.tn"],
    platform: "woocommerce",
    adapterKey: "woocommerce-pages",
    requestDelayMs: 1500,
    maxConcurrency: 2,
    notes: "L’API publique WooCommerce Store ne liste que quelques produits : les fiches produits (JSON-LD Rank Math) sont lues à la place. Frais de livraison publiés dans les données structurées.",
  },
  {
    slug: "parafendri",
    name: "Para Fendri",
    baseUrl: "https://parafendri.tn",
    allowedHosts: ["parafendri.tn", "www.parafendri.tn"],
    platform: "prestashop",
    adapterKey: "prestashop",
    requestDelayMs: 1500,
    maxConcurrency: 2,
  },
  {
    slug: "parapharmacieplus",
    name: "Parapharmacie Plus",
    baseUrl: "https://parapharmacieplus.tn",
    allowedHosts: ["parapharmacieplus.tn", "www.parapharmacieplus.tn"],
    platform: "custom",
    adapterKey: "parapharmacieplus",
    requestDelayMs: 1500,
    maxConcurrency: 2,
  },
  {
    slug: "paraland",
    name: "Paraland",
    baseUrl: "https://paraland.tn",
    allowedHosts: ["paraland.tn", "www.paraland.tn"],
    platform: "prestashop",
    adapterKey: "prestashop",
    requestDelayMs: 1500,
    maxConcurrency: 2,
  },
  {
    slug: "parashop",
    name: "Parashop",
    baseUrl: "https://www.parashop.tn",
    allowedHosts: ["www.parashop.tn", "parashop.tn"],
    platform: "opencart",
    adapterKey: "opencart",
    requestDelayMs: 1500,
    maxConcurrency: 2,
  },
  {
    slug: "tunisiepara",
    name: "Tunisie Para",
    baseUrl: "https://tunisiepara.com",
    allowedHosts: ["tunisiepara.com", "www.tunisiepara.com"],
    platform: "woocommerce",
    adapterKey: "woocommerce-store-api",
    requestDelayMs: 1500,
    maxConcurrency: 1,
    notes: "Catalogue lu via l’API publique WooCommerce Store (/wp-json/wc/store/v1/products). Ce site ne publie pas les codes-barres : rapprochement par marque, nom et contenance.",
  },
];

export function getMerchantConfig(slug: string): MerchantConfig | undefined {
  return MERCHANTS.find((m) => m.slug === slug);
}
