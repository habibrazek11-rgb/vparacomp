import { sql } from "drizzle-orm";
import sharp from "sharp";
import { fetch as undiciFetch } from "undici";
import type { Database } from "../db/client";
import { safeDispatcher } from "../scraper/http";
import { assertSafeOutboundUrl } from "../security/url";
import { SANTEACCESS_BASE, Session } from "./santeaccess";

/**
 * Visual fingerprints of product photos, to confirm that a VeraPara product and
 * a Santé Access article are the same item: the supplier often uses the brand's
 * own packshot, like the shop. A difference hash (256 bits) of the photo,
 * trimmed and flattened on white, stays almost identical across sizes and
 * compressions of the same image.
 *
 * Measured on 900 pairs: the same packshot differs by ≤ 30 bits, two different
 * products never by less than 38. A different photo proves nothing (the
 * supplier may use another shot): photos only ever confirm a match.
 */

export const SAME_PHOTO_MAX_DISTANCE = 30;

/** Hosts of VeraPara's photos (its upload service and image proxy). */
const PHOTO_HOST = /(^|\.)(ufs\.sh|utfs\.io|blob\.vercel-storage\.com|verapara\.tn)$/i;
const MAX_BYTES = 3_000_000;

export async function fingerprint(buf: Buffer): Promise<string> {
  const { data } = await sharp(buf, { limitInputPixels: 40_000_000 })
    .flatten({ background: "#ffffff" })
    .trim({ threshold: 20 })
    .greyscale()
    .resize(17, 16, { fit: "fill" })
    .raw()
    .toBuffer({ resolveWithObject: true });
  let hex = "";
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x += 4) {
      let nibble = 0;
      for (let k = 0; k < 4; k++) nibble = (nibble << 1) | (data[y * 17 + x + k] < data[y * 17 + x + k + 1] ? 1 : 0);
      hex += nibble.toString(16);
    }
  }
  return hex;
}

export function photoDistance(a: string, b: string): number {
  let d = 0;
  for (let i = 0; i < a.length && i < b.length; i++) {
    let x = parseInt(a[i], 16) ^ parseInt(b[i], 16);
    while (x) {
      d += x & 1;
      x >>= 1;
    }
  }
  return d;
}

async function downloadPublic(url: string): Promise<Buffer> {
  const u = new URL(url);
  if (!PHOTO_HOST.test(u.hostname)) throw new Error(`Hôte d’image non autorisé : ${u.hostname}`);
  const safe = await assertSafeOutboundUrl(url, [u.hostname]);
  const res = await undiciFetch(safe.toString(), { dispatcher: safeDispatcher, signal: AbortSignal.timeout(30_000), redirect: "error" });
  if (res.status !== 200 || !/^image\//.test(res.headers.get("content-type") ?? "")) {
    await res.body?.cancel();
    throw new Error(`Image indisponible (HTTP ${res.status})`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_BYTES) throw new Error("Image trop volumineuse");
  return buf;
}

/** Supplier thumbnails are 80 px: ask for a larger one. */
const supplierPhotoUrl = (u: string) => u.replace(/([?&])w=\d+&h=\d+/, "$1w=300&h=300");

/**
 * Fingerprints of these photo URLs (cached in image_fingerprints). Missing or
 * broken photos give no fingerprint. Downloads a few at a time.
 */
export async function getFingerprints(db: Database, urls: string[], opts: { log?: (m: string) => void } = {}): Promise<Map<string, string>> {
  const unique = [...new Set(urls.filter(Boolean))];
  const out = new Map<string, string>();
  if (!unique.length) return out;
  const cached = await db.execute<{ url: string; hash: string | null }>(
    sql`select url, hash from image_fingerprints where url in (${sql.join(unique.map((u) => sql`${u}`), sql`, `)})`,
  );
  const known = new Set<string>();
  for (const r of cached.rows) {
    known.add(r.url);
    if (r.hash) out.set(r.url, r.hash);
  }
  const todo = unique.filter((u) => !known.has(u));
  if (!todo.length) return out;
  opts.log?.(`Photos : ${todo.length} à analyser`);
  const session = new Session("vparacomp/1.0 (comparateur de prix)", 60_000);
  let done = 0;
  const work = async (url: string) => {
    let hash: string | null = null;
    let error: string | null = null;
    try {
      const buf = url.startsWith(SANTEACCESS_BASE) ? await session.image(supplierPhotoUrl(url)) : await downloadPublic(url);
      hash = await fingerprint(buf);
      out.set(url, hash);
    } catch (e) {
      error = (e as Error).message.slice(0, 300);
    }
    await db.execute(sql`
      insert into image_fingerprints (url, hash, error, fetched_at) values (${url}, ${hash}, ${error}, now())
      on conflict (url) do update set hash = excluded.hash, error = excluded.error, fetched_at = now()`);
    done++;
    if (done % 200 === 0) opts.log?.(`Photos : ${done}/${todo.length}`);
  };
  // Four downloads at a time: polite with the supplier's server.
  const queue = [...todo];
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      for (let u = queue.shift(); u; u = queue.shift()) await work(u);
    }),
  );
  return out;
}
