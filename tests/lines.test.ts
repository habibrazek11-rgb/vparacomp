import { describe, expect, it } from "vitest";
import { lineKey, lineName, matchLine, normalizeKeyword, titleAfterBrand } from "@/lib/matching/lines";

describe("lineKey", () => {
  it("takes the first distinctive word after the brand", () => {
    expect(lineKey("SVR TOPIALYSE GEL LAVANT 200ML", ["SVR"])).toBe("topialyse");
    expect(lineKey("SVR CICAVIT+ GEL MOUSSANT 200ML", ["SVR"])).toBe("cicavit");
    expect(lineKey("LA ROCHE POSAY EFFACLAR GEL 400ML", ["La Roche-Posay"])).toBe("effaclar");
  });
  it("takes two words when the first is short", () => {
    expect(lineKey("SVR SUN SECURE BLUR SPF50+ 50ML", ["SVR"])).toBe("sun secure");
  });
  it("gives no range for a generic start", () => {
    expect(lineKey("URIAGE EAU THERMALE 300ML", ["Uriage"])).toBeNull();
    expect(lineKey("SVR AMPOULE HYDRA B 30ML", ["SVR"])).toBeNull();
  });
});

describe("matchLine", () => {
  const lines = [
    { id: 1, keywords: ["sun secure"] },
    { id: 2, keywords: ["biotic"] },
    { id: 3, keywords: ["hydra"] },
  ];
  it("matches whole words only", () => {
    expect(matchLine(["SVR SUN SECURE CREME SPF50+"], lines, ["SVR"])?.id).toBe(1);
    expect(matchLine(["SVR HYDRALIANE CREME"], lines, ["SVR"])).toBeNull();
  });
  it("prefers the keyword right after the brand", () => {
    expect(matchLine(["SVR BIOTIC HYDRA CREME"], lines, ["SVR"])?.id).toBe(2);
    expect(matchLine(["SVR C EYE BIOTIC"], lines, ["SVR"])?.id).toBe(2);
  });
});

describe("helpers", () => {
  it("normalizes names and keywords", () => {
    expect(lineName("sun secure")).toBe("Sun Secure");
    expect(normalizeKeyword("Sun-Secure")).toBe("sun secure");
    expect(titleAfterBrand("Avène Cleanance gel", ["AVENE"])).toEqual(["cleanance", "gel"]);
  });
});
