"use server";

import { sql } from "drizzle-orm";
import { refresh } from "next/cache";
import { z } from "zod";
import { requireRole } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { assignLines, refreshLines } from "@/lib/matching/line-store";
import { normalizeKeyword } from "@/lib/matching/lines";
import { rateLimit } from "@/lib/security/rate-limit";
import type { ActionResult } from "./admin";

/**
 * Ranges ("gammes") and their purchase conditions (admin only). Every change
 * recomputes net costs and proposed prices, since /admin/tarifs reads them live.
 */

async function run(fn: (userId: number) => Promise<string>): Promise<ActionResult> {
  try {
    const user = await requireRole("admin");
    const limited = await rateLimit("admin-action", String(user.id), 240, 60);
    if (!limited.ok) throw new Error("Trop d’actions en peu de temps, patientez une minute.");
    const message = await fn(user.id);
    refresh();
    return { ok: true, message };
  } catch (err) {
    const e = err as Error & { digest?: string };
    if (e.digest) throw err;
    if (err instanceof z.ZodError) return { ok: false, error: err.issues[0]?.message ?? "Données invalides" };
    const msg = e.message || "Enregistrement impossible";
    if (/product_lines_brand_name_uq/.test(msg)) return { ok: false, error: "Une gamme porte déjà ce nom dans cette marque." };
    return { ok: false, error: msg };
  }
}

const id = z.coerce.number().int().positive();
const keywordList = z
  .string()
  .max(500)
  .transform((s) => [...new Set(s.split(/[,;\n]/).map(normalizeKeyword).filter((k) => k.length >= 2))])
  .refine((k) => k.length > 0, "Indiquez au moins un mot-clé (le nom de la gamme tel qu’il apparaît dans les titres).");
const lineName = z.string().trim().min(2, "Nom trop court").max(120);

async function brandOfLine(lineId: number): Promise<number> {
  const r = await getDb().execute<{ brand_id: number }>(sql`select brand_id from product_lines where id = ${lineId}`);
  if (!r.rows[0]) throw new Error("Gamme introuvable.");
  return r.rows[0].brand_id;
}

/** Detect ranges from titles and place products (one brand, or all). */
export async function detectLinesAction(brandId?: number): Promise<ActionResult> {
  return run(async () => {
    const b = brandId === undefined ? undefined : id.parse(brandId);
    const r = await refreshLines(getDb(), { brandId: b });
    return `${r.created} nouvelle(s) gamme(s) détectée(s) · ${r.assigned} produit(s) classé(s) automatiquement.`;
  });
}

export async function createLineAction(brandId: number, input: { name: string; keywords: string }): Promise<ActionResult> {
  return run(async () => {
    const b = id.parse(brandId);
    const name = lineName.parse(input.name);
    const keywords = keywordList.parse(input.keywords.trim() || name);
    const db = getDb();
    await db.execute(sql`insert into product_lines (brand_id, name, keywords) values (${b}, ${name}, ${textArray(keywords)})`);
    const n = await assignLines(db, { brandId: b });
    return `Gamme « ${name} » créée · ${n} produit(s) classé(s) automatiquement dans la marque.`;
  });
}

export async function updateLineAction(lineId: number, input: { name: string; keywords: string }): Promise<ActionResult> {
  return run(async () => {
    const l = id.parse(lineId);
    const name = lineName.parse(input.name);
    const keywords = keywordList.parse(input.keywords);
    const db = getDb();
    const brandId = await brandOfLine(l);
    await db.execute(sql`update product_lines set name = ${name}, keywords = ${textArray(keywords)}, updated_at = now() where id = ${l}`);
    await assignLines(db, { brandId });
    return `Gamme « ${name} » enregistrée, produits reclassés.`;
  });
}

/** Move everything of one range (keywords, products set by hand, conditions) into another, then delete it. */
export async function mergeLineAction(sourceId: number, targetId: number): Promise<ActionResult> {
  return run(async () => {
    const s = id.parse(sourceId);
    const t = id.parse(targetId);
    if (s === t) throw new Error("Choisissez une autre gamme.");
    const db = getDb();
    const brandId = await brandOfLine(s);
    if ((await brandOfLine(t)) !== brandId) throw new Error("Les deux gammes doivent être de la même marque.");
    await db.transaction(async (tx) => {
      await tx.execute(sql`
        update product_lines set keywords = (select array(select distinct unnest(a.keywords || b.keywords)) from product_lines a, product_lines b
          where a.id = ${t} and b.id = ${s}), updated_at = now() where id = ${t}`);
      await tx.execute(sql`update product_line_members set line_id = ${t}, updated_at = now() where line_id = ${s}`);
      await tx.execute(sql`update line_terms set line_id = ${t}, updated_at = now() where line_id = ${s}`);
      await tx.execute(sql`delete from product_lines where id = ${s}`);
    });
    await assignLines(db, { brandId });
    return "Gammes fusionnées. Vérifiez les conditions : celles des deux gammes sont maintenant sur la même.";
  });
}

export async function deleteLineAction(lineId: number): Promise<ActionResult> {
  return run(async () => {
    const l = id.parse(lineId);
    const db = getDb();
    const brandId = await brandOfLine(l);
    await db.execute(sql`delete from product_lines where id = ${l}`);
    await assignLines(db, { brandId });
    return "Gamme supprimée avec ses conditions ; ses produits passent sans gamme.";
  });
}

/** Put a product in a range by hand (kept when ranges are re-detected); "auto" gives it back to detection. */
export async function setProductLineAction(productId: number, value: string): Promise<ActionResult> {
  return run(async () => {
    const p = id.parse(productId);
    const db = getDb();
    if (value === "auto") {
      await db.execute(sql`delete from product_line_members where product_id = ${p}`);
      const b = await db.execute<{ brand_id: number | null }>(sql`select brand_id from products where id = ${p}`);
      if (b.rows[0]?.brand_id) await assignLines(db, { brandId: b.rows[0].brand_id });
      return "Classement automatique rétabli pour ce produit.";
    }
    const line = value === "none" ? null : id.parse(value);
    if (line !== null) {
      const ok = await db.execute(sql`select 1 from product_lines l join products p on p.brand_id = l.brand_id where l.id = ${line} and p.id = ${p}`);
      if (!ok.rows.length) throw new Error("Cette gamme n’est pas de la marque du produit.");
    }
    await db.execute(sql`
      insert into product_line_members (product_id, line_id, manual, updated_at) values (${p}, ${line}, true, now())
      on conflict (product_id) do update set line_id = excluded.line_id, manual = true, updated_at = now()`);
    return line === null ? "Produit retiré de sa gamme." : "Produit classé dans la gamme.";
  });
}

/* ------------------------------------------------------------------ */
/* Conditions                                                          */
/* ------------------------------------------------------------------ */

const optNum = (min: number, max: number, int = false) =>
  z.preprocess(
    (v) => (v === "" || v === null || v === undefined ? null : typeof v === "string" ? Number(v.replace(",", ".")) : v),
    (int ? z.number({ message: "Nombre entier attendu" }).int("Nombre entier attendu") : z.number({ message: "Nombre attendu" })).min(min).max(max).nullable(),
  );
const optDate = z.preprocess((v) => (v === "" || v === undefined ? null : v), z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date invalide").nullable());

const termsSchema = z
  .object({
    id: id.optional(),
    brandId: id,
    lineId: id.nullable(),
    discountPercent: optNum(0, 90),
    promoBuy: optNum(1, 1000, true),
    promoFree: optNum(0, 1000, true),
    startsOn: optDate,
    endsOn: optDate,
    depot: z.string().trim().max(120).nullable(),
    note: z.string().trim().max(500).nullable(),
  })
  .refine((d) => (d.promoBuy === null) === (d.promoFree === null), { message: "Promotion : indiquez N et M (M = 0 pour aucune promotion)." })
  .refine((d) => d.discountPercent !== null || d.promoBuy !== null, { message: "Indiquez une remise ou une promotion N+M." })
  .refine((d) => !d.startsOn || !d.endsOn || d.startsOn <= d.endsOn, { message: "La date de fin est avant la date de début." })
  .refine((d) => d.promoFree === null || d.promoBuy === null || d.promoFree <= d.promoBuy, {
    message: "Promotion inhabituelle : plus de gratuits que d’achetés. Vérifiez N et M.",
  });

export type LineTermsInput = z.input<typeof termsSchema>;

/**
 * Save the conditions of a range (or of the whole brand when lineId is null).
 * Two periods of the same range may not overlap: only one set of conditions
 * applies on a given day, so there is never a doubt about which one counts.
 */
export async function saveLineTermsAction(input: LineTermsInput): Promise<ActionResult> {
  return run(async (userId) => {
    const d = termsSchema.parse(input);
    const db = getDb();
    if (d.lineId !== null && (await brandOfLine(d.lineId)) !== d.brandId) throw new Error("Gamme d’une autre marque.");
    const overlap = await db.execute<{ starts_on: string | null; ends_on: string | null }>(sql`
      select starts_on::text, ends_on::text from line_terms
      where brand_id = ${d.brandId} and line_id is not distinct from ${d.lineId} ${d.id ? sql`and id <> ${d.id}` : sql``}
        and coalesce(starts_on, '-infinity'::date) <= coalesce(${d.endsOn}::date, 'infinity'::date)
        and coalesce(ends_on, 'infinity'::date) >= coalesce(${d.startsOn}::date, '-infinity'::date)
      limit 1`);
    if (overlap.rows[0]) {
      const o = overlap.rows[0];
      throw new Error(
        `Une autre condition couvre déjà cette période (${o.starts_on ? `du ${frDate(o.starts_on)}` : "sans début"} ${o.ends_on ? `au ${frDate(o.ends_on)}` : "sans fin"}). Terminez-la ou modifiez-la d’abord.`,
      );
    }
    const v = {
      discount: d.discountPercent,
      buy: d.promoBuy,
      free: d.promoFree,
      starts: d.startsOn,
      ends: d.endsOn,
      depot: d.depot || null,
      note: d.note || null,
    };
    if (d.id) {
      const r = await db.execute(sql`
        update line_terms set discount_percent = ${v.discount}, promo_buy_qty = ${v.buy}, promo_free_qty = ${v.free},
          starts_on = ${v.starts}::date, ends_on = ${v.ends}::date, depot = ${v.depot}, note = ${v.note}, updated_by = ${userId}, updated_at = now()
        where id = ${d.id} and brand_id = ${d.brandId}`);
      if (!r.rowCount) throw new Error("Condition introuvable.");
    } else {
      await db.execute(sql`
        insert into line_terms (brand_id, line_id, discount_percent, promo_buy_qty, promo_free_qty, starts_on, ends_on, depot, note, updated_by)
        values (${d.brandId}, ${d.lineId}, ${v.discount}, ${v.buy}, ${v.free}, ${v.starts}::date, ${v.ends}::date, ${v.depot}, ${v.note}, ${userId})`);
    }
    return "Conditions enregistrées : coûts nets et prix proposés recalculés.";
  });
}

/** End a period today (it stops applying tomorrow). */
export async function endLineTermsAction(termsId: number): Promise<ActionResult> {
  return run(async () => {
    const t = id.parse(termsId);
    await getDb().execute(sql`update line_terms set ends_on = greatest(coalesce(starts_on, current_date), current_date), updated_at = now() where id = ${t}`);
    return "Condition terminée aujourd’hui.";
  });
}

export async function deleteLineTermsAction(termsId: number): Promise<ActionResult> {
  return run(async () => {
    await getDb().execute(sql`delete from line_terms where id = ${id.parse(termsId)}`);
    return "Condition supprimée.";
  });
}

function frDate(iso: string) {
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
}

function textArray(keywords: string[]) {
  return sql`array[${sql.join(keywords.map((k) => sql`${k}`), sql`, `)}]::text[]`;
}
