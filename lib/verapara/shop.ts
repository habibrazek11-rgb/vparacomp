import { Pool, type PoolClient } from "pg";

/**
 * Access to the VeraPara shop's own database (Prisma schema: "Product",
 * "Promotion", "Category"). This is the live store, separate from
 * vparacomp's DATABASE_URL:
 *
 * - the catalogue is read from it (active products, price, stock, live promotion);
 * - the only write is `setShopPrice`, one product's "price" column, called when an
 *   admin applies a price in /admin/tarifs. It refuses to write if the price in the
 *   shop is no longer the one vparacomp last saw.
 *
 * Prices in the shop are TND as double precision; vparacomp works in integer
 * millimes, so values are converted at this boundary only.
 */

type GlobalWithShop = typeof globalThis & { __vparaShopPool?: Pool };
const g = globalThis as GlobalWithShop;

export function shopConfigured(): boolean {
  return Boolean(process.env.VERAPARA_DATABASE_URL);
}

function shopPool(): Pool {
  if (g.__vparaShopPool) return g.__vparaShopPool;
  const url = process.env.VERAPARA_DATABASE_URL;
  if (!url) throw new Error("VERAPARA_DATABASE_URL n’est pas configurée.");
  // Neon URLs carry sslmode / channel_binding: set them as explicit options instead.
  const u = new URL(url);
  const channelBinding = u.searchParams.get("channel_binding") === "require";
  u.search = "";
  const pool = new Pool({
    connectionString: u.toString(),
    max: 3,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 15_000,
    // TLS with verification, except for a local test database on this machine.
    ssl: /^(localhost|127\.0\.0\.1)$/.test(u.hostname) ? false : { rejectUnauthorized: true },
    enableChannelBinding: channelBinding,
    application_name: "vparacomp",
  });
  pool.on("error", (err) => console.error("[shop-db] idle client error", err.message));
  g.__vparaShopPool = pool;
  return pool;
}

export async function closeShopDb(): Promise<void> {
  if (g.__vparaShopPool) {
    await g.__vparaShopPool.end();
    g.__vparaShopPool = undefined;
  }
}

export const toMillimes = (tnd: number | null | undefined): number | null =>
  tnd === null || tnd === undefined || !Number.isFinite(tnd) ? null : Math.round(tnd * 1000);

export type ShopProduct = {
  id: string;
  title: string;
  slug: string;
  priceMillimes: number;
  compareAtMillimes: number | null;
  /** Live promotion (percent) and the resulting selling price, when one applies now. */
  promoPercent: number | null;
  effectivePriceMillimes: number;
  barcode: string | null;
  sku: string | null;
  vendor: string | null;
  category: string | null;
  imageUrl: string | null;
  quantity: number;
  inStock: boolean;
};

type Row = {
  id: string;
  status: string;
  isActive: boolean;
  title: string;
  slug: string;
  price: number;
  compareAt: number | null;
  barcode: string | null;
  sku: string | null;
  vendor: string | null;
  category: string | null;
  image: string | null;
  quantity: number;
  trackQuantity: boolean;
  continueSellingWhenOutOfStock: boolean;
  promo: number | null;
};

const SELECT = `
  select p.id, p.status, p."isActive", p.title, p.slug, p.price, p."compareAt", p.barcode, p.sku, p.vendor, c.name as category,
    p.images[1] as image, p.quantity, p."trackQuantity", p."continueSellingWhenOutOfStock",
    (select max(pr."discountPercent") from "Promotion" pr
      where pr."productId" = p.id and pr."isActive"
        and (pr."startDate" is null or pr."startDate" <= (now() at time zone 'utc'))
        and (pr."endDate" is null or pr."endDate" > (now() at time zone 'utc'))) as promo
  from "Product" p
  left join "Category" c on c.id = p."categoryId"`;

function mapRow(r: Row): ShopProduct {
  const price = toMillimes(r.price) ?? 0;
  const promo = r.promo && r.promo > 0 && r.promo < 100 ? r.promo : null;
  return {
    id: r.id,
    title: r.title,
    slug: r.slug,
    priceMillimes: price,
    compareAtMillimes: toMillimes(r.compareAt),
    promoPercent: promo,
    effectivePriceMillimes: promo ? Math.round((price * (100 - promo)) / 100) : price,
    // Some barcodes were typed with a stray prefix ("§3662…"): keep digits only.
    barcode: r.barcode ? r.barcode.replace(/\D/g, "") || null : null,
    sku: r.sku,
    vendor: r.vendor,
    category: r.category,
    imageUrl: r.image,
    quantity: r.quantity,
    inStock: !r.trackQuantity || r.continueSellingWhenOutOfStock || r.quantity > 0,
  };
}

async function readOnly<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await shopPool().connect();
  try {
    await c.query("begin read only");
    const out = await fn(c);
    await c.query("commit");
    return out;
  } catch (e) {
    await c.query("rollback").catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

/** Every product currently published on verapara.tn (status ACTIVE). */
export async function listShopProducts(): Promise<ShopProduct[]> {
  return readOnly(async (c) => {
    const res = await c.query<Row>(`${SELECT} where p.status = 'ACTIVE' and p."isActive" order by p."createdAt", p.id`);
    return res.rows.map(mapRow);
  });
}

export async function getShopProduct(id: string): Promise<(ShopProduct & { published: boolean }) | null> {
  return readOnly(async (c) => {
    const res = await c.query<Row>(`${SELECT} where p.id = $1`, [id]);
    const r = res.rows[0];
    return r ? { ...mapRow(r), published: r.status === "ACTIVE" && r.isActive } : null;
  });
}

export class ShopPriceConflict extends Error {}

/**
 * Change one product's price in the shop. The row is locked and the current
 * price must still be `expectedMillimes`, otherwise nothing is written.
 */
export async function setShopPrice(id: string, expectedMillimes: number, newMillimes: number): Promise<void> {
  if (!Number.isInteger(newMillimes) || newMillimes <= 0) throw new Error("Prix invalide.");
  const c = await shopPool().connect();
  try {
    await c.query("begin");
    const cur = await c.query<{ price: number }>(`select price from "Product" where id = $1 for update`, [id]);
    if (!cur.rows[0]) throw new ShopPriceConflict("Produit introuvable dans la boutique VeraPara.");
    const current = toMillimes(cur.rows[0].price);
    if (current !== expectedMillimes) {
      throw new ShopPriceConflict(
        `Le prix dans la boutique (${((current ?? 0) / 1000).toFixed(3)} DT) a changé depuis la dernière synchronisation : resynchronisez VeraPara puis réessayez.`,
      );
    }
    const upd = await c.query(`update "Product" set price = $2, "updatedAt" = (now() at time zone 'utc') where id = $1`, [id, newMillimes / 1000]);
    if (upd.rowCount !== 1) throw new Error("Mise à jour refusée par la boutique.");
    await c.query("commit");
  } catch (e) {
    await c.query("rollback").catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}
