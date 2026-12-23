import { describe, expect, it } from "vitest";
import { pageWindow } from "../components/admin/ui";
import { containedWords } from "../lib/matching/auto-review";

describe("containedWords", () => {
  it("accepts the same name plus one or two words", () => {
    expect(containedWords("lait hydratant", "lait hydratant flacon")).toBe(1);
    expect(containedWords("eau micellaire peaux seches", "eau micellaire peau seche")).toBe(0); // same words: handled elsewhere
    expect(containedWords("serum anti rides retinol", "serum anti rides retinol skin booster")).toBe(2);
  });
  it("refuses different or too vague names", () => {
    expect(containedWords("shampooing normalisant cheveux gras", "shampooing fortifiant cheveux gras")).toBe(0);
    expect(containedWords("shampooing", "shampooing anti chute")).toBe(0);
    expect(containedWords("creme", "creme visage nuit riche")).toBe(0);
  });
});

describe("pageWindow", () => {
  it("numbers the first, last and nearby pages", () => {
    expect(pageWindow(1, 3)).toEqual([1, 2, 3]);
    expect(pageWindow(10, 89)).toEqual([1, null, 8, 9, 10, 11, 12, null, 89]);
    expect(pageWindow(89, 89)).toEqual([1, null, 87, 88, 89]);
  });
});

describe("titleNumbers", async () => {
  const { titleNumbers } = await import("../lib/matching/product-merge");
  it("keeps quantities and references, not sizes or SPF", () => {
    expect([...titleNumbers("quies cire naturelle boite de 4")]).toEqual(["4"]);
    expect([...titleNumbers("bariesun creme spf50+ 50ml")]).toEqual([]);
    expect([...titleNumbers("neuromag b6 30 gelules")].sort()).toEqual(["30", "6"]);
  });
});
