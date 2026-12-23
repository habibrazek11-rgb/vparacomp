import { describe, expect, it } from "vitest";
import { identityLetters, scoreSupplierPair, supplierText, wordsMatch } from "@/lib/suppliers/vera-resolve";

const pair = (sa: string, own: string, brand: string | null) => scoreSupplierPair({ title: sa, brand: null }, { title: own, brand });

describe("Santé Access ↔ VeraPara", () => {
  it("reads abbreviations and box counts", () => {
    expect(supplierText("AKTIV MENO COMP B/30")).toContain("30 UNITES");
    expect(supplierText("DERCOS SH ANTI-PELL CH/SECS 200ML")).toContain("SHAMPOOING ANTIPELLICULAIRE");
    expect(wordsMatch("eclair", "eclaircissant")).toBe(true);
    expect(wordsMatch("nett", "nettoyante")).toBe(true);
    expect(wordsMatch("ch", "chaud")).toBe(false);
  });

  it("links the same product written in short", () => {
    const r = pair("CLARENIA HYDRAEFFECT+ MOUSSE NETT HYDRA 150ML", "CLARENIA HYDRAEFFECT+ MOUSSE NETTOYANTE HYDRATANTE 150ML", "clarenia");
    expect(r.conflicts).toEqual([]);
    expect(r.score).toBeGreaterThanOrEqual(0.85);
    const v = pair("AKTIV VITAMINE K2+D3 COMP B/30", "AKTIV VITAMINE K2+D3 30 COMPRIMES", "AKTIV");
    expect(v.conflicts).toEqual([]);
    expect(v.score).toBe(1);
  });

  it("refuses another size, count, vitamin or shade", () => {
    expect(pair("SVR TOPIALYSE HUILE LAVANTE P/S 400ML", "SVR TOPIALYSE HUILE LAVANTE 1L", "SVR").conflicts).toContain("contenances différentes");
    expect(pair("DUREX EXTRA SAFE B/12", "DUREX PRESERVATIF EXTRA SAFE BT 3", "Durex").conflicts.join()).toMatch(/chiffres/);
    expect(pair("BIOHERBS VITAMINE C COMPLEXE GELULES B/60", "BIOHERBS VITAMINE B COMPLEXE 60 GELULES", "Bioherbs").conflicts.join()).toMatch(/lettres/);
    expect(pair("PHYTO COLOR COLORATION PERMANENTE BLOND CLAIR 8", "PHYTO COLOR 9 BLOND TRES CLAIR", "Phyto").conflicts.join()).toMatch(/chiffres/);
  });

  it("keeps a word that names another version as a doubt", () => {
    expect(pair("GUM BAD ORTHO TRAVEL 125", "GUM BROSSE A DENTS ORTHO (125)", "Gum").doubts.join()).toMatch(/travel/);
  });

  it("accepts brand spellings and ranges filed as brands", () => {
    expect(scoreSupplierPair({ title: "ADERMA BIOLOGY AC GLOBAL SOIN ANTI-IMPERFECTIONS 40ML", brand: "Aderma" }, { title: "A-DERMA BIOLOGY AC GLOBAL SOIN ANTI IMPERFECTIONS 40ML", brand: "A-Derma" }).conflicts).toEqual([]);
    expect(scoreSupplierPair({ title: "DERCOS SH ANTI-PELL 200ML", brand: "Dercos" }, { title: "VICHY DERCOS SHAMPOOING ANTI PELLICULAIRE 200ML", brand: "Vichy" }).conflicts).toEqual([]);
  });

  it("ignores durations", () => {
    expect(pair("ROGE CA DEO STICK FRAICHEUR 48H MENTHE 50ML", "ROGE CAVAILLES STICK DEODORANT FRAICHEUR MENTHE 50ML", "Roge Cavailles").doubts.join()).not.toMatch(/chiffre/);
  });

  it("reads one-letter identities", () => {
    expect([...identityLetters("AKTIV MAGNESIUM VITAMINES C+E")]).toEqual(["c", "e"]);
    expect([...identityLetters("HUILE D ARGAN")]).toEqual([]);
  });
});

describe("brand of the article", () => {
  it("keeps an article brand the product title does not name", () => {
    const r = scoreSupplierPair({ title: "ADOLOR CR GEL 50GR", brand: "Adolor" }, { title: "CYTOL CYTOLNAT ARTHROGINE GEL CREME 50ML", brand: null });
    expect(r.score).toBeLessThan(0.75);
    expect(r.doubts.join()).toMatch(/marque/);
  });
});

describe("shades", () => {
  const own = { title: "BIODERMA PHOTODERM COVER TOUCH MINERAL TRES CLAIRE SPF50+ 40G", brand: "Bioderma" };
  it("refuses another shade", () => {
    const r = scoreSupplierPair({ title: "BIODERMA PHOTODERM COVER TOUCH CLAIR SPF50+ 40GR", brand: "Bioderma" }, own);
    expect(r.conflicts.join()).toMatch(/teintes/);
  });
  it("accepts the same shade written differently", () => {
    const r = scoreSupplierPair({ title: "BIODERMA PHOTODERM COVER TOUCH TRES CLAIR SPF50+ 40GR", brand: "Bioderma" }, own);
    expect(r.conflicts).toEqual([]);
    const t = scoreSupplierPair(
      { title: "BIODERMA PHOTODERM COVER TOUCH CLAIR SPF50+ 40GR", brand: "Bioderma" },
      { title: "BIODERMA PHOTODERM COVER TOUCH MINERAL TEINTE CLAIRE SPF50+ 40G", brand: "Bioderma" },
    );
    expect(t.conflicts).toEqual([]);
  });
});
