import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { fingerprint, photoDistance, SAME_PHOTO_MAX_DISTANCE } from "@/lib/suppliers/image-fingerprint";

/** A white image with a dark rectangle (a "bottle") at a given place. */
async function shape(w: number, h: number, box: { left: number; top: number; width: number; height: number }, format: "png" | "jpeg" = "png", labelAt = 1 / 3) {
  const bottle = await sharp({ create: { width: box.width, height: box.height, channels: 3, background: "#203060" } }).png().toBuffer();
  const label = await sharp({ create: { width: Math.round(box.width / 2), height: Math.round(box.height / 4), channels: 3, background: "#e0c040" } }).png().toBuffer();
  return sharp({ create: { width: w, height: h, channels: 3, background: "#ffffff" } })
    .composite([
      { input: bottle, left: box.left, top: box.top },
      { input: label, left: box.left + Math.round(box.width / 4), top: box.top + Math.round(box.height * labelAt) },
    ])
    [format]()
    .toBuffer();
}

describe("photo fingerprints", () => {
  it("is the same for one packshot at another size and compression", async () => {
    const a = await fingerprint(await shape(600, 600, { left: 200, top: 100, width: 200, height: 400 }));
    const b = await fingerprint(await shape(300, 300, { left: 100, top: 50, width: 100, height: 200 }, "jpeg"));
    expect(photoDistance(a, b)).toBeLessThanOrEqual(SAME_PHOTO_MAX_DISTANCE);
  });
  it("differs for another label layout", async () => {
    const a = await fingerprint(await shape(600, 600, { left: 200, top: 100, width: 200, height: 400 }));
    const b = await fingerprint(await shape(600, 600, { left: 200, top: 100, width: 200, height: 400 }, "png", 0.72));
    expect(photoDistance(a, b)).toBeGreaterThan(SAME_PHOTO_MAX_DISTANCE);
  });
  it("counts differing bits", () => {
    expect(photoDistance("f0", "0f")).toBe(8);
    expect(photoDistance("ab", "ab")).toBe(0);
  });
});
