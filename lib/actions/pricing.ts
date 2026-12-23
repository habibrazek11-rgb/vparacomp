"use server";

import { eq, sql } from "drizzle-orm";
import { refresh } from "next/cache";
import { z } from "zod";
import { requireRole } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { purchaseTerms } from "@/lib/db/schema";
import { rateLimit } from "@/lib/security/rate-limit";
import { writePrice } from "@/lib/verapara/apply";
import { shopConfigured } from "@/lib/verapara/shop";
import type { ActionResult } from "./admin";

/** Apply a selling price to the VeraPara shop (admin only). The write and its guards are in lib/verapara/apply.ts. */

type Input = { productId: number; priceMillimes: number; source: "suggestion" | "manual"; confirmLargeStep?: boolean };
const inputSchema = z.object({
  productId: z.coerce.number().int().positive(),
  priceMillimes: z.coerce.number().int().min(100, "Prix trop bas").max(10_000_000, "Prix trop élevé"),
  source: z.enum(["suggestion", "manual"]),
  confirmLargeStep: z.boolean().optional(),
});

async function run(fn: (userId: number) => Promise<string>): Promise<ActionResult> {
  try {
    const user = await requireRole("admin");
    if (!shopConfigured()) throw new Error("VERAPARA_DATABASE_URL n’est pas configurée : impossible d’écrire dans la boutique.");
    const limited = await rateLimit("price-apply", String(user.id), 600, 60);
    if (!limited.ok) throw new Error("Trop de modifications en peu de temps, patientez une minute.");
    const message = await fn(user.id);
    refresh();
    return { ok: true, message };
  } catch (err) {
    const e = err as Error & { digest?: string };
    if (e.digest) throw err;
    if (err instanceof z.ZodError) return { ok: false, error: err.issues[0]?.message ?? "Données invalides" };
    return { ok: false, error: e.message || "Modification impossible" };
  }
}

export async function applyOwnPriceAction(input: Input): Promise<ActionResult> {
  return run(async (userId) => {
    const d = inputSchema.parse(input);
    return `Prix appliqué sur verapara.tn. ${await writePrice(userId, d.productId, d.priceMillimes, d.source, undefined, d.confirmLargeStep === true)}`;
  });
}

/** Apply several suggestions; each product succeeds or fails on its own. A change over ±50 % is never confirmed in bulk. */
export async function applyOwnPricesAction(inputs: Input[]): Promise<ActionResult> {
  return run(async (userId) => {
    const list = z.array(inputSchema).min(1).max(100).parse(inputs);
    let ok = 0;
    const errors: string[] = [];
    for (const d of list) {
      try {
        await writePrice(userId, d.productId, d.priceMillimes, d.source);
        ok++;
      } catch (e) {
        errors.push((e as Error).message);
      }
    }
    if (!ok && errors.length) throw new Error(`Aucun prix appliqué. ${errors.slice(0, 3).join(" · ")}`);
    return `${ok} prix appliqué(s) sur verapara.tn.${errors.length ? ` ${errors.length} refusé(s) : ${errors.slice(0, 3).join(" · ")}` : ""}`;
  });
}

/* ------------------------------------------------------------------ */
/* Negotiated purchase terms                                           */
/* ------------------------------------------------------------------ */

const optNum = (min: number, max: number, int = false) =>
  z.preprocess(
    (v) => (v === "" || v === null || v === undefined ? null : typeof v === "string" ? Number(v.replace(",", ".")) : v),
    (int ? z.number().int() : z.number()).min(min).max(max).nullable(),
  );

const termsSchema = z
  .object({
    productId: z.coerce.number().int().positive(),
    priceTtcMillimes: z.number().int().min(1).max(10_000_000).nullable(),
    discountPercent: optNum(0, 100),
    promoBuy: optNum(1, 1000, true),
    promoFree: optNum(0, 1000, true),
    minMarginPercent: optNum(0, 90),
    note: z.string().trim().max(500).nullable(),
  })
  .refine((d) => (d.promoBuy === null) === (d.promoFree === null), { message: "Promotion : indiquez N et M (M = 0 pour aucune promotion)." });

export type PurchaseTermsInput = z.input<typeof termsSchema>;

/** Save (or clear, when every field is empty) the negotiated purchase terms of a product. */
export async function savePurchaseTermsAction(input: PurchaseTermsInput): Promise<ActionResult> {
  try {
    const user = await requireRole("admin");
    const limited = await rateLimit("admin-action", String(user.id), 240, 60);
    if (!limited.ok) throw new Error("Trop d’actions en peu de temps, patientez une minute.");
    const d = termsSchema.parse(input);
    const db = getDb();
    const empty = d.priceTtcMillimes === null && d.discountPercent === null && d.promoBuy === null && d.minMarginPercent === null && !d.note;
    if (empty) {
      await db.delete(purchaseTerms).where(eq(purchaseTerms.productId, d.productId));
    } else {
      const values = {
        priceTtcMillimes: d.priceTtcMillimes,
        discountPercent: d.discountPercent,
        promoBuyQty: d.promoBuy,
        promoFreeQty: d.promoFree,
        minMarginPercent: d.minMarginPercent,
        note: d.note || null,
        updatedBy: user.id,
        updatedAt: new Date(),
      };
      await db.insert(purchaseTerms).values({ productId: d.productId, ...values }).onConflictDoUpdate({ target: purchaseTerms.productId, set: values });
    }
    refresh();
    return { ok: true, message: empty ? "Conditions négociées effacées : valeurs Santé Access rétablies." : "Conditions d’achat enregistrées, prix proposé recalculé." };
  } catch (err) {
    const e = err as Error & { digest?: string };
    if (e.digest) throw err;
    if (err instanceof z.ZodError) return { ok: false, error: err.issues[0]?.message ?? "Données invalides" };
    return { ok: false, error: e.message || "Enregistrement impossible" };
  }
}

/** Put back the price that was there before a change (latest change of that product only). */
export async function revertOwnPriceAction(changeId: number): Promise<ActionResult> {
  return run(async (userId) => {
    const cid = z.coerce.number().int().positive().parse(changeId);
    const res = await getDb().execute<{ product_id: number | null; old_price_millimes: number; status: string; newer: boolean }>(sql`
      select c.product_id, c.old_price_millimes, c.status,
        exists (select 1 from own_price_changes n where n.shop_product_id = c.shop_product_id and n.id > c.id) as newer
      from own_price_changes c where c.id = ${cid}`);
    const c = res.rows[0];
    if (!c || !c.product_id) throw new Error("Modification introuvable.");
    if (c.status !== "applied" || c.newer) throw new Error("Seule la dernière modification d’un produit peut être annulée.");
    return `Modification annulée. ${await writePrice(userId, c.product_id, c.old_price_millimes, "revert", cid)}`;
  });
}
