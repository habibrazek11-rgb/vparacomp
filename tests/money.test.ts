import { describe, expect, it } from "vitest";
import { discountPercent, formatTnd, minorUnitsToMillimes, parsePriceToMillimes } from "../lib/money";

describe("parsePriceToMillimes", () => {
  it.each([
    ["42,667 TND", 42667],
    ["42.667", 42667],
    ["74,400 DT", 74400],
    ["1 250,500 DT", 1250500],
    ["1.250,500 TND", 1250500],
    ["1,250.500", 1250500],
    ["59.400D.T", 59400],
    ["18.60", 18600],
    ["60", 60000],
    ["25.000 DT", 25000],
    ["  9,9 ", 9900],
    ["1.250.000", 1250000000],
    [42.667, 42667],
    [60, 60000],
  ])("parses %s", (input, expected) => {
    expect(parsePriceToMillimes(input)).toBe(expected);
  });

  it.each([null, undefined, "", "Prix sur demande", -5, Number.NaN, {}])("rejects %s", (input) => {
    expect(parsePriceToMillimes(input as unknown)).toBeNull();
  });
});

describe("minorUnitsToMillimes", () => {
  it("converts WooCommerce Store API amounts", () => {
    expect(minorUnitsToMillimes("59400", 3)).toBe(59400);
    expect(minorUnitsToMillimes("5940", 2)).toBe(59400);
    expect(minorUnitsToMillimes(null, 3)).toBeNull();
  });
});

describe("formatTnd", () => {
  it("uses French grouping with three decimals", () => {
    expect(formatTnd(42667)).toBe("42,667 DT");
    expect(formatTnd(1250500)).toBe("1 250,500 DT");
    expect(formatTnd(null)).toBe("—");
  });
});

describe("discountPercent", () => {
  it("computes the discount and ignores non-discounts", () => {
    expect(discountPercent(45803, 50892)).toBe(10);
    expect(discountPercent(50000, 50000)).toBeNull();
    expect(discountPercent(60000, 50000)).toBeNull();
  });
});
