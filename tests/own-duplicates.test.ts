import { describe, expect, it } from "vitest";
import { identityNumbers } from "../lib/matching/attributes";
import { variantDifference } from "../lib/matching/own-duplicates";

describe("variantDifference", () => {
  it("flags a variant word present on one side only", () => {
    expect(variantDifference("biotaches ecran invisible spf50", "biotaches ecran teintee spf50")).toEqual(expect.arrayContaining(["invisible", "teintee"]));
    expect(variantDifference("dercos shampooing cheveux normaux a gras", "dercos shampooing cheveux secs")).not.toHaveLength(0);
    expect(variantDifference("stick levres grenade", "stick levres bordeaux")).toEqual(expect.arrayContaining(["grenade", "bordeaux"]));
  });
  it("ignores plural and harmless words", () => {
    expect(variantDifference("creme anti taches zones sensibles", "creme anti tache zone sensible")).toEqual([]);
    expect(variantDifference("shampooing doux cheveux", "shampooing doux")).toEqual([]);
  });
});

describe("identityNumbers", () => {
  it("does not treat SPF or spacing as a different reference", () => {
    expect(identityNumbers("bariesun creme teintee spf50+")).toEqual(identityNumbers("bariesun creme teintee spf 50 +"));
    expect(identityNumbers("brosse a dents tb30")).toEqual(identityNumbers("tb 30 brosse a dents"));
  });
  it("still separates different formulations", () => {
    expect(identityNumbers("serum b3")).not.toEqual(identityNumbers("serum b5"));
    expect(identityNumbers("deo 48h")).not.toEqual(identityNumbers("deo 72h"));
  });
});

describe("variantConflict (VeraPara close-out)", async () => {
  const { variantConflict } = await import("../lib/matching/own-duplicates");
  it("lets one name omit a form or skin-type word", () => {
    expect(variantConflict("repair", "repair creme mains")).toEqual([]);
    expect(variantConflict("sebium h2o eau micellaire", "sebium h2o solution micellaire")).toEqual([]);
    expect(variantConflict("hygiene intime woman", "gel hygiene intime femme")).toEqual([]);
  });
  it("refuses meaningful omissions and two different forms", () => {
    expect(variantConflict("fotoprotector gel cream", "fotoprotector gel creme kids")).not.toEqual([]);
    expect(variantConflict("claris sun teinte", "claris sun")).not.toEqual([]);
    expect(variantConflict("multivitamine sans sucre", "women s multi")).not.toEqual([]);
    expect(variantConflict("lotion solaire", "lait solaire")).not.toEqual([]);
  });
});
