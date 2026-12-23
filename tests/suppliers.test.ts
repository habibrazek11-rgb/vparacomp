import { describe, expect, it } from "vitest";
import { deriveAttributes } from "@/lib/matching/attributes";
import { priceFloor, suggestWithCost, DEFAULT_PRICING_RULES } from "@/lib/pricing";
import { effectiveUnitCost, expandAbbreviations, parsePromo, parseSanteAccessCatalogue } from "@/lib/suppliers/parse";

const row = (id: string, code: string, name: string, avail: string, ht: string, tva: string, ttc: string, img = true) => `
  <tr>
    <td>${img ? `<a class="fancybox-thumbs" href="#"><img src="https://b2b.santeaccess.tn/media/thumb.php?f=${id}.jpg&w=80&h=80"></a>` : ""}</td>
    <td class="font-weight-bold">${code}</td>
    <td>${name}</td>
    <td class="text-center"><a href="#" class="addToCart" data-id="${id}" data-name="${name}" onClick="afficherDetailsProduit('id','${id}');"><i></i></a></td>
    <td class="font-12">${avail}</td>
    <td class="font-12">${ht}</td>
    <td class="font-12">${tva}</td>
    <td class="font-12">${ttc}</td>
    <td class="font-12 text-right text-orange">--</td>
    <td class="font-12 text-right text-orange"></td>
  </tr>`;

const PAGE = `<table id="recherche-table"><tbody id="recherche-table-body">
  ${row("111.1", "220693", "AVENE CICALFATE+ CREME 100ML", "", "39,838", "19", "47,407")}
  ${row("222.2", "AVENHYD048", "AVENE BOX  HYDRANCE RICHE + 2 CADEAUX", '<span class="non-disponible">Non disponible</span>', "32,742", "19", "38,963")}
  ${row("333.3", "X1", "BIODERMA SENSIBIO H2O 500ML", '<span class="stock-limite">Stock limité</span> <span class="promo">Promotion 6+1</span>', "30,000", "19", "35,700", false)}
  ${row("444.4", "6192482800033", "ALANIA JARDIN SECRET HUILE 150ML", "Promotion 10+2", "10,000", "7", "10,700")}
  ${row("111.1", "220693", "DUPLICATE ROW", "", "1,000", "19", "1,190")}
</tbody></table>`;

describe("Santé Access catalogue parser", () => {
  const rows = parseSanteAccessCatalogue(PAGE);

  it("reads every distinct article", () => {
    expect(rows.map((r) => r.externalId)).toEqual(["111.1", "222.2", "333.3", "444.4"]);
  });

  it("parses prices, VAT and availability", () => {
    expect(rows[0]).toMatchObject({ code: "220693", priceHtMillimes: 39838, vatPercent: 19, priceTtcMillimes: 47407, availability: "in_stock", promoBuyQty: null, effectiveCostMillimes: 47407 });
    expect(rows[1].availability).toBe("out_of_stock");
    expect(rows[1].title).toBe("AVENE BOX HYDRANCE RICHE + 2 CADEAUX");
  });

  it("reads the N+M formula and the real unit cost", () => {
    expect(rows[2]).toMatchObject({ promoBuyQty: 6, promoFreeQty: 1, stockLimited: true, availability: "in_stock", effectiveCostMillimes: 30600, imageUrl: null });
    expect(rows[3]).toMatchObject({ promoBuyQty: 10, promoFreeQty: 2, effectiveCostMillimes: 8917 });
  });

  it("keeps only checksum-valid barcodes", () => {
    expect(rows[0].gtin).toBeNull(); // internal 6-digit code
    expect(rows[3].gtin).toBe("6192482800033");
  });
});

describe("promotions", () => {
  it("parses formulas", () => {
    expect(parsePromo("Promotion 6+1")).toEqual({ buy: 6, free: 1 });
    expect(parsePromo("Non disponible Promotion 120+40")).toEqual({ buy: 120, free: 40 });
    expect(parsePromo("Stock limité")).toBeNull();
    expect(parsePromo("Promotion 0+1")).toBeNull();
  });
  it("computes the effective cost", () => {
    expect(effectiveUnitCost(10000, { buy: 6, free: 1 })).toBe(8571);
    expect(effectiveUnitCost(10000, { buy: 1, free: 1 })).toBe(5000);
    expect(effectiveUnitCost(10000, null)).toBe(10000);
    expect(effectiveUnitCost(null, { buy: 6, free: 1 })).toBeNull();
  });
});

describe("abbreviation expansion", () => {
  it("expands wholesale abbreviations", () => {
    expect(expandAbbreviations("ACARLIS MOUSSE NETT PURIFIANTE PMG 150ML")).toBe("ACARLIS MOUSSE NETTOYANT PURIFIANTE PEAUX MIXTES A GRASSES 150ML");
    expect(expandAbbreviations("NUXE CR P/S 50ML")).toBe("NUXE CREME PEAUX SECHES 50ML");
    expect(expandAbbreviations("ACARLIS SHAMP ANTI-PELL TRIPLE ACTION 200ML")).toContain("SHAMPOOING");
    // Words that merely contain an abbreviation are untouched.
    expect(expandAbbreviations("CREME CRAYON")).toBe("CREME CRAYON");
  });
  it("restores units cut by the 50-character limit", () => {
    const t = "ACARLIS MASQUE CAPILLAIRE PURIFIANT CHVX GRAS 200M";
    expect(deriveAttributes(expandAbbreviations(t)).sizeValue).toBe(200);
    expect(expandAbbreviations("VITAMINE B 2M")).toBe("VITAMINE B 2M"); // short title: not truncated
  });
  it("keeps box counts for matching", () => {
    expect(deriveAttributes(expandAbbreviations("4 FOLIC COMP B/30")).unitCount).toBe(30);
  });
});

describe("cost-aware price suggestion", () => {
  const rules = DEFAULT_PRICING_RULES; // 1 % under the market, rounded to 0,100

  it("computes the floor as a share of the selling price", () => {
    expect(priceFloor(8500, 15, rules)).toBe(10000); // 8.5 / 0.85
    expect(priceFloor(8501, 15, rules)).toBe(10100);
  });

  it("follows the market when the margin allows it", () => {
    const s = suggestWithCost(12000, 11000, 8000, rules, 15);
    expect(s).toMatchObject({ action: "lower", suggestedMillimes: 10800, floorApplied: false, belowCost: false, marginMillimes: 4000 });
    expect(s.marginPercent).toBe(33.3);
  });

  it("never suggests below cost + minimum margin", () => {
    const s = suggestWithCost(12000, 9000, 8500, rules, 15);
    expect(s).toMatchObject({ suggestedMillimes: 10000, floorApplied: true, action: "lower" });
    expect(s.suggestedMarginPercent).toBe(15);
  });

  it("flags a price at or below cost and raises it", () => {
    const s = suggestWithCost(8000, null, 8500, rules, 15);
    expect(s).toMatchObject({ belowCost: true, action: "raise", suggestedMillimes: 10000, floorApplied: true });
  });

  it("suggests a listing price for products VeraPara does not sell", () => {
    expect(suggestWithCost(null, 20000, 10000, rules, 15)).toMatchObject({ action: "list", suggestedMillimes: 19800, marginMillimes: null });
    expect(suggestWithCost(null, null, 10000, rules, 15)).toMatchObject({ action: "none", suggestedMillimes: null });
  });
});

describe("expandAbbreviations (designations seen on Santé Access)", () => {
  it("expands truncated words", async () => {
    const { expandAbbreviations } = await import("@/lib/suppliers/parse");
    expect(expandAbbreviations("SVR SEBIACLEAR GEL MOUSS 200ML")).toBe("SVR SEBIACLEAR GEL MOUSSANT 200ML");
    expect(expandAbbreviations("SVR SEBIACLEAR EAU MICELL 400ML")).toBe("SVR SEBIACLEAR EAU MICELLAIRE 400ML");
    expect(expandAbbreviations("CREME SFP50 40ML")).toBe("CREME SPF50 40ML");
    expect(expandAbbreviations("ELGYDIUM DENTIF BLANCHEUR 75ML")).toBe("ELGYDIUM DENTIFRICE BLANCHEUR 75ML");
  });
});
