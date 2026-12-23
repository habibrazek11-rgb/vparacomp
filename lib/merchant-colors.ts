import { MERCHANTS } from "./merchants/registry";

/**
 * Categorical palette (validated 8-slot order, light surface). A merchant's
 * colour follows the merchant (registry order), never its rank in a chart.
 */
export const SERIES = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"];

export function merchantColor(slug: string): string {
  const i = MERCHANTS.findIndex((m) => m.slug === slug);
  return i >= 0 && i < SERIES.length ? SERIES[i] : "#8a8f8d";
}
