import "./scripts/_env";
import sharp from "sharp";
import { sql } from "drizzle-orm";
import { getDb, closeDb } from "./lib/db/client";
import { Session } from "./lib/suppliers/santeaccess";
const S = new Session("Mozilla/5.0 vparacomp-bot", 60000);
const UA = "Mozilla/5.0 vparacomp-bot";
async function bytes(url: string) {
  const r = await fetch(url, { headers: { "user-agent": UA } });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return Buffer.from(await r.arrayBuffer());
}
// dHash 16x16 → 256 bits, on the trimmed image flattened on white
async function dhash(buf: Buffer) {
  const img = sharp(buf).flatten({ background: "#ffffff" }).trim({ threshold: 20 }).greyscale().resize(17, 16, { fit: "fill" });
  const { data } = await img.raw().toBuffer({ resolveWithObject: true });
  const bits: number[] = [];
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) bits.push(data[y * 17 + x] < data[y * 17 + x + 1] ? 1 : 0);
  return bits;
}
const ham = (a: number[], b: number[]) => a.reduce((n, v, i) => n + (v !== b[i] ? 1 : 0), 0);
const own = (u: string) => (u.startsWith("/api/image?url=") ? decodeURIComponent(u.slice(15)) : u);
const sa = (u: string) => u.replace(/&w=80&h=80/, "&w=300&h=300");
(async () => {
  const db = getDb();
  const pairs = await db.execute<any>(sql`select o.image_url own_img, si.image_url sa_img, si.title, p.brand_id from supplier_items si join products p on p.id=si.product_id
    join merchant_offers o on o.product_id=p.id join merchants m on m.id=o.merchant_id and m.is_own_store
    where si.image_url is not null and o.image_url is not null order by random() limit 30`);
  const same: number[] = [], diff: number[] = [];
  const hashes: { brand: number; o: number[]; s: number[] }[] = [];
  for (const p of pairs.rows) {
    try { const o = await dhash(await bytes(own(p.own_img))); const s = await dhash(await S.image(sa(p.sa_img))); hashes.push({ brand: p.brand_id, o, s }); same.push(ham(o, s)); }
    catch (e) { console.log("err", (e as Error).message.slice(0, 120)); }
  }
  for (let i = 0; i < hashes.length; i++) for (let j = 0; j < hashes.length; j++) if (i !== j) diff.push(ham(hashes[i].o, hashes[j].s));
  const q = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return [0, .1, .25, .5, .75, .9].map((f) => s[Math.floor(f * (s.length - 1))]); };
  console.log("true pairs", same.length, q(same), "\nother pairs", diff.length, q(diff));
  console.log("true pairs sorted", [...same].sort((a,b)=>a-b).join(" "));
})().finally(closeDb);
