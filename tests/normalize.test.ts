import { describe, expect, it } from "vitest";
import {
  extractPackMultiplier,
  extractShade,
  extractSize,
  extractSpf,
  extractUnitCount,
  findGtinInText,
  isPromoBundle,
  isValidGtin,
  normalizeGtin,
  normalizeText,
  slugify,
} from "../lib/text/normalize";

describe("normalizeText", () => {
  it("strips accents, punctuation and case", () => {
    expect(normalizeText("Rogé Cavaillès Déo-Soin Homme")).toBe("roge cavailles deo soin homme");
    expect(normalizeText("La Roche-Posay Cicaplast Baume B5+")).toBe("la roche posay cicaplast baume b5+");
  });
  it("keeps decimal numbers and normalises multipliers", () => {
    expect(normalizeText("Huile 0,5 L")).toBe("huile 0.5 l");
    expect(normalizeText("Ampoules 14*6ML")).toBe("ampoules 14x6ml");
  });
  it("normalises Arabic", () => {
    expect(normalizeText("كريمٌ مرطّب")).toBe("كريم مرطب");
    expect(normalizeText("أحمد ٣٠ مل")).toBe("احمد 30 مل");
  });
});

describe("sizes and variants", () => {
  it.each([
    ["Lipikar Gel Lavant 750ml", { value: 750, unit: "ml" }],
    ["Cicaplast Baume B5, 100 ml", { value: 100, unit: "ml" }],
    ["Savon surgras 100Gr", { value: 100, unit: "g" }],
    ["Eau thermale 0,3 L", { value: 300, unit: "ml" }],
    ["Huile 1 L", { value: 1000, unit: "ml" }],
    ["Crème 5 CL", { value: 50, unit: "ml" }],
    ["Omega 3 90 gélules", null],
  ])("extractSize(%s)", (title, expected) => {
    expect(extractSize(title)).toEqual(expected);
  });

  it("detects SPF levels", () => {
    expect(extractSpf("Anthelios UVMune 400 SPF50+")).toBe("50+");
    expect(extractSpf("Fluide SPF 30")).toBe("30");
    expect(extractSpf("Nuxuriance Anti-Taches SPF30 + Collagène")).toBe("30");
    expect(extractSpf("Gel lavant")).toBeNull();
  });

  it("counts units and packs", () => {
    expect(extractUnitCount("QURIOS ZINC +VIT C BOOST GELULES B/30")).toBe(30);
    expect(extractUnitCount("Young Health Omega 3 90 gélules")).toBe(90);
    expect(extractPackMultiplier("Lot de 2 shampooings 200ml")).toBe(2);
    expect(extractPackMultiplier("Duo gel lavant")).toBe(2);
    expect(extractPackMultiplier("Luxeol 14x6ml")).toBe(14);
    expect(extractPackMultiplier("Crème 50ml")).toBe(1);
  });

  it("flags promotional bundles", () => {
    expect(isPromoBundle("Lipikar Baume AP+M 200ml + Gel Lavant 100ml offert")).toBe(true);
    expect(isPromoBundle("Coffret Nuxe Huile Prodigieuse")).toBe(true);
    expect(isPromoBundle("Baume 200ml+Cicavit")).toBe(true);
    expect(isPromoBundle("Cicaplast Baume B5+ SPF50 40ml")).toBe(false);
    expect(isPromoBundle("Zinc +Vit C gélules")).toBe(false);
    expect(isPromoBundle("Nuxe Huile Prodigieuse 100ml + Rêve de Miel Gel 200ml")).toBe(true);
  });

  it("extracts shades", () => {
    expect(extractShade("Fond de teint teinte claire 30ml")).toBe("claire");
    expect(extractShade("Rouge à lèvres N°02")).toBe("02");
  });
});

describe("GTIN", () => {
  it("validates check digits", () => {
    expect(isValidGtin("3337872418815")).toBe(true);
    expect(isValidGtin("3337872418816")).toBe(false);
    expect(isValidGtin("6192338400103")).toBe(true);
  });
  it("normalises and rejects non-global codes", () => {
    expect(normalizeGtin("  3337875816809 ")).toBe("3337875816809");
    expect(normalizeGtin("036000291452")).toBe("0036000291452"); // UPC-A
    expect(normalizeGtin("1234567969640")).toBeNull(); // placeholder
    expect(normalizeGtin("2000000012345")).toBeNull(); // in-store code
    expect(normalizeGtin("4683")).toBeNull();
  });
  it("finds barcodes in URL slugs", () => {
    expect(findGtinInText("/visage/5594-uriage-hyseac-3-regul-spf30-40ml-3661434010095.html")).toBe("3661434010095");
    expect(findGtinInText("/4683-sensation-by-divine.html")).toBeNull();
  });
});

describe("slugify", () => {
  it("creates URL-safe slugs", () => {
    expect(slugify("La Roche-Posay Cicaplast Baume B5+ 40ml")).toBe("la-roche-posay-cicaplast-baume-b5-40ml");
  });
});
