import { describe, expect, it } from "vitest";
import { rulesFromSettings, suggestPrice, targetPrice } from "@/lib/pricing";

const rules = { undercutPercent: 1, roundingMillimes: 100, raiseGapPercent: 5 };

describe("targetPrice", () => {
  it("undercuts and rounds down", () => {
    expect(targetPrice(42_500, rules)).toBe(42_000); // 42.075 → 42.000
  });
  it("is always strictly below the market minimum", () => {
    expect(targetPrice(1_000, { ...rules, undercutPercent: 0 })).toBe(900);
    expect(targetPrice(1_000, { ...rules, undercutPercent: 0, roundingMillimes: 1 })).toBe(999);
  });
});

describe("suggestPrice", () => {
  it("suggests lowering when beaten", () => {
    const s = suggestPrice(45_000, 42_500, rules);
    expect(s.position).toBe("beaten");
    expect(s.action).toBe("lower");
    expect(s.diffMillimes).toBe(2_500);
    expect(s.diffPercent).toBe(5.9);
    expect(s.suggestedMillimes).toBe(42_000);
  });
  it("keeps the price when slightly cheaper", () => {
    const s = suggestPrice(41_000, 42_500, rules);
    expect(s).toMatchObject({ position: "cheapest", action: "keep", suggestedMillimes: 41_000 });
  });
  it("suggests raising when far below the market but stays under it", () => {
    const s = suggestPrice(30_000, 42_500, rules);
    expect(s).toMatchObject({ position: "cheapest", action: "raise", suggestedMillimes: 42_000 });
  });
  it("handles equality and missing competitors", () => {
    expect(suggestPrice(42_500, 42_500, rules).position).toBe("equal");
    expect(suggestPrice(42_500, null, rules)).toMatchObject({ position: "alone", action: "none" });
  });
  it("reads settings defensively", () => {
    expect(rulesFromSettings({ "pricing.undercut_percent": "2", "pricing.rounding_millimes": -5 })).toEqual({
      undercutPercent: 2,
      roundingMillimes: 100,
      raiseGapPercent: 5,
    });
  });
});

describe("purchase terms", () => {
  it("applies discount then free goods", async () => {
    const { netUnitCost } = await import("@/lib/pricing");
    expect(netUnitCost({ priceTtcMillimes: 10_000, discountPercent: 5, promoBuy: 6, promoFree: 1 })).toBe(8_143);
    expect(netUnitCost({ priceTtcMillimes: 10_000, discountPercent: null, promoBuy: 6, promoFree: 0 })).toBe(10_000);
    expect(netUnitCost({ priceTtcMillimes: null, discountPercent: 10, promoBuy: null, promoFree: null })).toBeNull();
  });

  it("negotiated fields win one by one, empty keeps the supplier value", async () => {
    const { mergeTerms } = await import("@/lib/pricing");
    const supplier = { priceTtcMillimes: 20_000, discountPercent: null, promoBuy: 10, promoFree: 2 };
    expect(mergeTerms(supplier, { discountPercent: 8 })).toEqual({ priceTtcMillimes: 20_000, discountPercent: 8, promoBuy: 10, promoFree: 2 });
    expect(mergeTerms(supplier, { priceTtcMillimes: 18_000, promoBuy: 1, promoFree: 0 })).toEqual({ priceTtcMillimes: 18_000, discountPercent: null, promoBuy: 1, promoFree: 0 });
    expect(mergeTerms(supplier, null)).toEqual(supplier);
  });
});
