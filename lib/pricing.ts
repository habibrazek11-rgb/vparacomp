/**
 * Suggested-price rules for the VeraPara competitor dashboard.
 *
 * These are *suggestions* only: nothing in the application ever writes a
 * price back to VeraPara. All amounts are integer millimes.
 */

export interface PricingRules {
  /** Target gap below the cheapest competitor, in percent (e.g. 1 = 1 %). */
  undercutPercent: number;
  /** Suggested prices are rounded down to a multiple of this (100 = 0,100 DT). */
  roundingMillimes: number;
  /** When VeraPara is cheaper than the market by more than this %, suggest a raise. */
  raiseGapPercent: number;
}

export const DEFAULT_PRICING_RULES: PricingRules = { undercutPercent: 1, roundingMillimes: 100, raiseGapPercent: 5 };

export type Position = "cheapest" | "equal" | "beaten" | "alone";

export interface Suggestion {
  position: Position;
  /** own − market minimum (positive = VeraPara is more expensive). */
  diffMillimes: number | null;
  /** diff relative to the market minimum, in percent (1 decimal). */
  diffPercent: number | null;
  suggestedMillimes: number | null;
  action: "lower" | "raise" | "keep" | "none";
}

function roundDown(value: number, step: number) {
  if (step <= 1) return Math.floor(value);
  return Math.floor(value / step) * step;
}

/** Price just under the market minimum, rounded, always strictly lower than it. */
export function targetPrice(marketMin: number, rules: PricingRules): number {
  const step = Math.max(1, Math.round(rules.roundingMillimes));
  let p = roundDown(marketMin * (1 - rules.undercutPercent / 100), step);
  if (p >= marketMin) p = roundDown(marketMin - 1, step);
  return Math.max(step, p);
}

export function suggestPrice(own: number | null, marketMin: number | null, rules: PricingRules = DEFAULT_PRICING_RULES): Suggestion {
  if (own === null || own <= 0) return { position: "alone", diffMillimes: null, diffPercent: null, suggestedMillimes: null, action: "none" };
  if (marketMin === null || marketMin <= 0) return { position: "alone", diffMillimes: null, diffPercent: null, suggestedMillimes: null, action: "none" };
  const diff = own - marketMin;
  const diffPercent = Math.round((diff / marketMin) * 1000) / 10;
  if (diff > 0) {
    return { position: "beaten", diffMillimes: diff, diffPercent, suggestedMillimes: targetPrice(marketMin, rules), action: "lower" };
  }
  if (diff === 0) {
    const t = targetPrice(marketMin, rules);
    return { position: "equal", diffMillimes: 0, diffPercent: 0, suggestedMillimes: t, action: t < own ? "lower" : "keep" };
  }
  // VeraPara is already the cheapest.
  if (-diffPercent > rules.raiseGapPercent) {
    const t = targetPrice(marketMin, rules);
    if (t > own) return { position: "cheapest", diffMillimes: diff, diffPercent, suggestedMillimes: t, action: "raise" };
  }
  return { position: "cheapest", diffMillimes: diff, diffPercent, suggestedMillimes: own, action: "keep" };
}

export function rulesFromSettings(values: Record<string, unknown>): PricingRules {
  const n = (k: string, d: number) => {
    const v = Number(values[k]);
    return Number.isFinite(v) && v >= 0 ? v : d;
  };
  return {
    undercutPercent: Math.min(50, n("pricing.undercut_percent", DEFAULT_PRICING_RULES.undercutPercent)),
    roundingMillimes: Math.min(10_000, n("pricing.rounding_millimes", DEFAULT_PRICING_RULES.roundingMillimes)),
    raiseGapPercent: Math.min(100, n("pricing.raise_gap_percent", DEFAULT_PRICING_RULES.raiseGapPercent)),
  };
}

/* ------------------------------------------------------------------ */
/* Purchase terms (negotiated with the supplier)                       */
/* ------------------------------------------------------------------ */

export interface PurchaseTerms {
  /** Purchase price TTC per unit, before discount and free goods. */
  priceTtcMillimes: number | null;
  /** Purchase discount ("remise"), percent of the price. */
  discountPercent: number | null;
  /** Free goods: buy N, get M free. M = 0 or null means none. */
  promoBuy: number | null;
  promoFree: number | null;
}

/**
 * Net unit cost: TTC × (1 − remise) × N / (N + M).
 * Example: 10,000 TTC, remise 5 %, 6+1 → 10,000 × 0.95 × 6/7 = 8,143.
 */
export function netUnitCost(t: PurchaseTerms): number | null {
  if (t.priceTtcMillimes === null || t.priceTtcMillimes <= 0) return null;
  const discount = Math.min(100, Math.max(0, t.discountPercent ?? 0));
  const buy = t.promoBuy ?? 0;
  const free = t.promoFree ?? 0;
  const promo = buy > 0 && free > 0 ? buy / (buy + free) : 1;
  return Math.round(t.priceTtcMillimes * (1 - discount / 100) * promo);
}

/** Negotiated values win field by field; an empty (null) field keeps the supplier's value. */
export function mergeTerms(supplier: PurchaseTerms, override: Partial<PurchaseTerms> | null): PurchaseTerms {
  const promoOverridden = override?.promoBuy != null || override?.promoFree != null;
  return {
    priceTtcMillimes: override?.priceTtcMillimes ?? supplier.priceTtcMillimes,
    discountPercent: override?.discountPercent ?? supplier.discountPercent,
    promoBuy: promoOverridden ? (override?.promoBuy ?? null) : supplier.promoBuy,
    promoFree: promoOverridden ? (override?.promoFree ?? null) : supplier.promoFree,
  };
}

/* ------------------------------------------------------------------ */
/* Purchase-cost aware suggestions (wholesale supplier prices)         */
/* ------------------------------------------------------------------ */

export interface CostSuggestion {
  /** Suggested selling price (TTC), or null when there is nothing to compare. */
  suggestedMillimes: number | null;
  action: "lower" | "raise" | "keep" | "list" | "none";
  /** True when the market-based price was raised to keep the minimum margin. */
  floorApplied: boolean;
  /** Current VeraPara price is at or below the purchase cost. */
  belowCost: boolean;
  /** Margin at the current VeraPara price (own − cost), and as % of the selling price. */
  marginMillimes: number | null;
  marginPercent: number | null;
  /** Margin at the suggested price. */
  suggestedMarginMillimes: number | null;
  suggestedMarginPercent: number | null;
}

function roundUp(value: number, step: number) {
  if (step <= 1) return Math.ceil(value);
  return Math.ceil(value / step) * step;
}

const pct = (margin: number, price: number) => (price > 0 ? Math.round((margin / price) * 1000) / 10 : null);

/** Lowest acceptable selling price: cost plus the minimum margin, rounded up. */
export function priceFloor(cost: number, minMarginPercent: number, rules: PricingRules): number {
  const m = Math.min(90, Math.max(0, minMarginPercent));
  // Margin is a share of the selling price (taux de marque): price = cost / (1 − m).
  return roundUp(cost / (1 - m / 100), Math.max(1, Math.round(rules.roundingMillimes)));
}

/**
 * Combine the market rule (just under the cheapest competitor) with the
 * purchase cost: the suggestion never goes below cost + minimum margin.
 * `own` null = VeraPara does not sell the product yet ("list" suggestion).
 */
export function suggestWithCost(
  own: number | null,
  marketMin: number | null,
  cost: number | null,
  rules: PricingRules = DEFAULT_PRICING_RULES,
  minMarginPercent = 10,
): CostSuggestion {
  const hasOwn = own !== null && own > 0;
  const margin = hasOwn && cost !== null ? own - cost : null;
  const base: CostSuggestion = {
    suggestedMillimes: null,
    action: "none",
    floorApplied: false,
    belowCost: hasOwn && cost !== null ? own <= cost : false,
    marginMillimes: margin,
    marginPercent: margin !== null ? pct(margin, own!) : null,
    suggestedMarginMillimes: null,
    suggestedMarginPercent: null,
  };
  let suggested: number | null;
  let action: CostSuggestion["action"];
  if (hasOwn) {
    const s = suggestPrice(own, marketMin, rules);
    suggested = s.action === "none" ? own : s.suggestedMillimes;
    action = s.action === "none" ? "keep" : s.action;
  } else if (marketMin !== null && marketMin > 0) {
    suggested = targetPrice(marketMin, rules);
    action = "list";
  } else {
    return base;
  }
  if (suggested !== null && cost !== null && cost > 0) {
    const floor = priceFloor(cost, minMarginPercent, rules);
    if (suggested < floor) {
      suggested = floor;
      base.floorApplied = true;
      if (hasOwn) action = floor > own! ? "raise" : floor < own! ? "lower" : "keep";
    }
  }
  base.suggestedMillimes = suggested;
  base.action = action;
  if (suggested !== null && cost !== null) {
    base.suggestedMarginMillimes = suggested - cost;
    base.suggestedMarginPercent = pct(suggested - cost, suggested);
  }
  return base;
}
