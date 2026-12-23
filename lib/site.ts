export const SITE = {
  name: process.env.NEXT_PUBLIC_SITE_NAME ?? "ParaCompare",
  tagline: "Comparateur de prix des parapharmacies en Tunisie",
  url: (process.env.SITE_URL ?? "http://localhost:3000").replace(/\/$/, ""),
  locale: "fr-TN",
};

export function absoluteUrl(path: string) {
  return `${SITE.url}${path.startsWith("/") ? path : `/${path}`}`;
}
