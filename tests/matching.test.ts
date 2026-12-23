import { describe, expect, it } from "vitest";
import { deriveAttributes } from "../lib/matching/attributes";
import { classifyCategory } from "../lib/matching/category";
import { scoreMatch, type Comparable } from "../lib/matching/score";
import { brandKey, canonicalBrandKey } from "../lib/matching/brands";

const c = (title: string, brand: string | null, brandId: number | null, gtin: string | null = null): Comparable => ({
  ...deriveAttributes(title, brand),
  brandId,
  gtin,
});

describe("scoreMatch", () => {
  it("matches the same product written differently", () => {
    const a = c("LA ROCHE POSAY CICAPLAST BAUME B5+ 40ML", "La Roche Posay", 1);
    const b = c("La Roche-Posay Cicaplast Baume B5+ 40ml", "La Roche-Posay", 1);
    const s = scoreMatch(a, b);
    expect(s.conflicts).toEqual([]);
    expect(s.score).toBeGreaterThanOrEqual(0.9);
  });

  it("never merges different sizes", () => {
    const s = scoreMatch(c("Cicaplast Baume B5 40ml", "LRP", 1), c("Cicaplast Baume B5 100ml", "LRP", 1));
    expect(s.conflicts.some((x) => x.includes("contenances"))).toBe(true);
  });

  it("treats SPF50 and SPF50+ as the same protection level", () => {
    const s = scoreMatch(c("Depiderm Soin Jour SPF50+ 30ml", "Uriage", 1), c("Depiderm Soin Jour SPF50 30ml", "Uriage", 1));
    expect(s.conflicts.some((x) => x.includes("SPF"))).toBe(false);
  });

  it("never merges different SPF levels", () => {
    const s = scoreMatch(c("Cicaplast Baume B5 SPF50 40ml", "LRP", 1), c("Cicaplast Baume B5 40ml", "LRP", 1));
    expect(s.conflicts.some((x) => x.includes("SPF"))).toBe(true);
  });

  it("never merges a promotional bundle with the plain product", () => {
    const s = scoreMatch(c("Lipikar Gel Lavant 750ml + 100ml offert", "LRP", 1), c("Lipikar Gel Lavant 750ml", "LRP", 1));
    expect(s.conflicts.length).toBeGreaterThan(0);
  });

  it("never merges different quantities or formulation numbers", () => {
    expect(scoreMatch(c("Omega 3 60 gélules", "YH", 2), c("Omega 3 90 gélules", "YH", 2)).conflicts.length).toBeGreaterThan(0);
    expect(scoreMatch(c("Hyalu B5 Sérum 30ml", "LRP", 1), c("Hyalu B3 Sérum 30ml", "LRP", 1)).conflicts.length).toBeGreaterThan(0);
  });

  it("never merges different brands or barcodes", () => {
    expect(scoreMatch(c("Gel lavant 500ml", "A", 1), c("Gel lavant 500ml", "B", 2)).conflicts).toContain("marques différentes");
    expect(
      scoreMatch(c("Gel lavant 500ml", "A", 1, "3337872418815"), c("Gel lavant 500ml", "A", 1, "3337875816809")).conflicts,
    ).toContain("codes-barres différents");
  });

  it("never merges different shades", () => {
    const s = scoreMatch(c("Fond de teint teinte claire 30ml", "X", 3), c("Fond de teint teinte doree 30ml", "X", 3));
    expect(s.conflicts.some((x) => x.includes("teintes"))).toBe(true);
  });
});

describe("brands", () => {
  it("normalises brand spellings", () => {
    expect(brandKey("La Roche-Posay")).toBe(brandKey("LA ROCHE POSAY"));
    expect(brandKey("Rogé Cavaillès")).toBe(brandKey("Roge Cavailles"));
    expect(canonicalBrandKey("LRP")).toBe("larocheposay");
    expect(brandKey("Forté Pharma")).toBe(brandKey("FORTE PHARMA"));
  });
});

describe("classifyCategory", () => {
  it("maps merchant categories to the canonical taxonomy", () => {
    expect(classifyCategory("Gel Douche & Savon Liquide", "Lipikar gel lavant").slug).toBe("corps");
    expect(classifyCategory("APRES SOLEIL", "Nuxe Sun lait").slug).toBe("solaire");
    expect(classifyCategory("mémoire et concentration", "Omega 3 90 gélules").slug).toBe("complements-alimentaires");
    expect(classifyCategory("Accueil", "Mustela shampooing doux bébé").slug).toBe("bebe-maman");
    expect(classifyCategory(null, "Tensiomètre électronique bras").slug).toBe("materiel-medical");
  });
});
