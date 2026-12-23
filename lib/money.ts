/**
 * Monetary helpers. All amounts are stored as integer millimes
 * (1 TND = 1000 millimes) to avoid floating-point errors.
 */

export type Millimes = number;

/**
 * Parse a Tunisian price string or number into millimes.
 *
 * Handles: "42,667 TND", "42.667", "1 250,500 DT", "1.250,500 TND",
 * "1,250.500", "59.400D.T", "18.60", "60", 42.667
 *
 * Tunisian stores usually show three decimals (millimes). Ambiguous
 * separators are resolved by looking at the digits after the last
 * separator: exactly three digits after a single separator followed by
 * nothing else is treated as decimal (TND convention), not thousands.
 */
export function parsePriceToMillimes(input: unknown): Millimes | null {
  if (input === null || input === undefined) return null;
  if (typeof input === "number") {
    if (!Number.isFinite(input) || input < 0) return null;
    return Math.round(input * 1000);
  }
  if (typeof input !== "string") return null;

  let s = input
    .replace(/&nbsp;|\u00a0|\u202f/g, " ")
    .replace(/(TND|DT|D\.T\.?|د\.ت|dinars?|TTC|HT)/gi, " ")
    .trim();

  const m = s.match(/\d[\d\s.,']*/);
  if (!m) return null;
  s = m[0].replace(/[\s']/g, "");
  s = s.replace(/[.,]+$/, "");
  if (!s) return null;

  const lastDot = s.lastIndexOf(".");
  const lastComma = s.lastIndexOf(",");
  let intPart: string;
  let decPart = "";

  if (lastDot === -1 && lastComma === -1) {
    intPart = s;
  } else if (lastDot !== -1 && lastComma !== -1) {
    // Both present: the last one is the decimal separator.
    const decSep = lastDot > lastComma ? "." : ",";
    const idx = Math.max(lastDot, lastComma);
    intPart = s.slice(0, idx).replace(/[.,]/g, "");
    decPart = s.slice(idx + 1);
    void decSep;
  } else {
    const sep = lastDot !== -1 ? "." : ",";
    const parts = s.split(sep);
    if (parts.length > 2) {
      // "1.250.000" -> thousands separators only
      intPart = parts.join("");
    } else {
      intPart = parts[0];
      decPart = parts[1] ?? "";
    }
  }

  if (!/^\d+$/.test(intPart || "0") || (decPart && !/^\d+$/.test(decPart))) return null;
  const whole = Number(intPart || "0");
  const frac = Number((decPart + "000").slice(0, 3));
  const value = whole * 1000 + frac;
  return Number.isSafeInteger(value) ? value : null;
}

/** Parse a decimal amount in minor units (e.g. WooCommerce Store API). */
export function minorUnitsToMillimes(value: string | number | null | undefined, minorUnit: number): Millimes | null {
  if (value === null || value === undefined || value === "") return null;
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n) || n < 0) return null;
  const factor = 10 ** (3 - minorUnit);
  return Math.round(n * factor);
}

const formatter = new Intl.NumberFormat("fr-TN", {
  minimumFractionDigits: 3,
  maximumFractionDigits: 3,
});

/** Format millimes as "42,667 DT" (French Tunisian convention). */
export function formatTnd(millimes: Millimes | null | undefined, opts: { withUnit?: boolean } = {}): string {
  if (millimes === null || millimes === undefined) return "—";
  const v = formatter.format(millimes / 1000).replace(/\u202f|\u00a0/g, " ");
  return opts.withUnit === false ? v : `${v} DT`;
}

/** Signed difference formatted with an explicit sign. */
export function formatTndDiff(millimes: Millimes): string {
  const sign = millimes > 0 ? "+" : millimes < 0 ? "−" : "";
  return `${sign}${formatTnd(Math.abs(millimes))}`;
}

export function discountPercent(price: Millimes | null, original: Millimes | null): number | null {
  if (!price || !original || original <= price) return null;
  return Math.round(((original - price) / original) * 1000) / 10;
}

export function formatPercent(v: number | null | undefined, digits = 1): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return `${v.toLocaleString("fr-FR", { maximumFractionDigits: digits, minimumFractionDigits: 0 })} %`;
}

/** Signed percentage ("+5,9 %", "−2 %"). */
export function formatPercentDiff(v: number | null | undefined, digits = 1): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  const sign = v > 0 ? "+" : v < 0 ? "−" : "";
  return `${sign}${formatPercent(Math.abs(v), digits)}`;
}

/** Convert a TND decimal string entered by a user (e.g. "45,5") into millimes. */
export function tndInputToMillimes(input: string): Millimes | null {
  return parsePriceToMillimes(input);
}
