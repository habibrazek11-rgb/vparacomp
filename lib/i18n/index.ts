import { ar } from "./ar";
import { fr, type Dictionary } from "./fr";

/**
 * Internationalisation. French is the primary language; the Arabic
 * dictionary and RTL direction are ready for a locale-prefixed route
 * group (e.g. app/[locale]) when Arabic is launched. Components use
 * logical CSS properties (ms/me/ps/pe/start/end) so layouts mirror in RTL.
 */
export const LOCALES = ["fr", "ar"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "fr";

const DICTS: Record<Locale, Dictionary> = { fr, ar };

export function getDictionary(locale: Locale = DEFAULT_LOCALE): Dictionary {
  return DICTS[locale] ?? fr;
}

export function localeDir(locale: Locale): "ltr" | "rtl" {
  return locale === "ar" ? "rtl" : "ltr";
}

export function intlLocale(locale: Locale): string {
  return locale === "ar" ? "ar-TN" : "fr-TN";
}

export const t = getDictionary();
