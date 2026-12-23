import { eq, sql } from "drizzle-orm";
import type { Database } from "../db/client";
import { brands } from "../db/schema";
import { normalizeText, slugify } from "../text/normalize";

/** Compact key: "La Roche-Posay" → "larocheposay". */
export function brandKey(name: string): string {
  return normalizeText(name).replace(/[^\p{L}\p{N}]/gu, "");
}

/** Known spellings that differ beyond accents/spacing. */
const ALIASES: Record<string, string> = {
  lrp: "larocheposay",
  larocheposaylaboratoiredermatologique: "larocheposay",
  aderma: "aderma",
  isis: "isispharma",
  fortepharma: "fortepharma",
  canpol: "canpolbabies",
  nuxeparis: "nuxe",
  vichylaboratoires: "vichy",
  avenepierrefabre: "avene",
  eauthermaleavene: "avene",
  svrlaboratoire: "svr",
  laboratoiressvr: "svr",
  bioderma: "bioderma",
  uriagelaboratoires: "uriage",
  eauthermaleuriage: "uriage",
};

export function canonicalBrandKey(name: string): string {
  const k = brandKey(name);
  return ALIASES[k] ?? k;
}

export interface BrandIndexEntry {
  id: number;
  key: string;
  spaced: string;
}

/** In-memory brand dictionary for a matching run. */
export class BrandResolver {
  private byKey = new Map<string, BrandIndexEntry>();
  private names = new Map<number, string>();
  private sorted: BrandIndexEntry[] = [];

  constructor(private readonly db: Database) {}

  async load() {
    const rows = await this.db.select({ id: brands.id, name: brands.name, key: brands.normalizedName }).from(brands);
    for (const r of rows) {
      this.add({ id: r.id, key: r.key, spaced: normalizeText(r.name) });
      this.names.set(r.id, r.name);
    }
  }

  nameOf(id: number): string | null {
    return this.names.get(id) ?? null;
  }

  private add(e: BrandIndexEntry) {
    this.byKey.set(e.key, e);
    this.sorted = [...this.byKey.values()].sort((a, b) => b.spaced.length - a.spaced.length);
  }

  /** Find or create the brand for a raw merchant value. */
  async resolve(raw: string | null | undefined): Promise<number | null> {
    if (!raw) return null;
    const name = raw.replace(/\s+/g, " ").trim();
    const key = canonicalBrandKey(name);
    if (key.length < 2) return null;
    const hit = this.byKey.get(key);
    if (hit) {
      // Upgrade display name if this spelling is nicer.
      if (name !== name.toUpperCase()) {
        await this.db
          .update(brands)
          .set({ name: sql`case when ${brands.name} = upper(${brands.name}) then ${name} else ${brands.name} end` })
          .where(eq(brands.id, hit.id));
      }
      return hit.id;
    }
    let slug = slugify(name, 80);
    const [row] = await this.db
      .insert(brands)
      .values({ name, normalizedName: key, slug })
      .onConflictDoNothing()
      .returning({ id: brands.id });
    let id = row?.id;
    if (!id) {
      const existing = await this.db.select({ id: brands.id }).from(brands).where(eq(brands.normalizedName, key));
      id = existing[0]?.id;
      if (!id) {
        // Slug collision with a different key.
        slug = `${slug}-${key.slice(0, 6)}`;
        const [r2] = await this.db.insert(brands).values({ name, normalizedName: key, slug }).onConflictDoNothing().returning({ id: brands.id });
        id = r2?.id;
      }
    }
    if (!id) return null;
    this.add({ id, key, spaced: normalizeText(name) });
    this.names.set(id, name);
    return id;
  }

  /** Detect a known brand at the start of a title (stores that do not publish brands). */
  detect(title: string): number | null {
    const t = normalizeText(title);
    for (const b of this.sorted) {
      if (b.spaced.length < 3) continue;
      if (t === b.spaced || t.startsWith(b.spaced + " ")) return b.id;
    }
    // Compact comparison handles "LAROCHE POSAY" vs "La Roche-Posay".
    const compact = t.replace(/\s/g, "");
    for (const b of this.sorted) {
      if (b.key.length >= 4 && compact.startsWith(b.key)) {
        const next = t.slice(0, b.key.length + 4);
        if (next.replace(/\s/g, "").startsWith(b.key)) return b.id;
      }
    }
    return null;
  }
}
