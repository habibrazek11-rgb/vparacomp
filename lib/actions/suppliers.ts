"use server";

import { and, eq, isNotNull, sql } from "drizzle-orm";
import { refresh } from "next/cache";
import { z } from "zod";
import { requireRole } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { settings, supplierItems, suppliers } from "@/lib/db/schema";
import { approveSafeSupplierProposals } from "@/lib/suppliers/bulk-approve";
import { mergeOwnDuplicate, rejectOwnDuplicate } from "@/lib/matching/own-duplicates";
import { rateLimit } from "@/lib/security/rate-limit";
import type { ActionResult } from "./admin";

/**
 * Wholesale supplier actions (admin area). Same rules as ./admin.ts: role
 * re-checked against the database, Zod validation, rate limit. Syncs are
 * only *requested* here; the worker runs them.
 */

const id = z.coerce.number().int().positive();

async function run(role: "analyst" | "admin", fn: (userId: number) => Promise<string | void>): Promise<ActionResult> {
  try {
    const user = await requireRole(role);
    const limited = await rateLimit("admin-action", String(user.id), 240, 60);
    if (!limited.ok) throw new Error("Trop d’actions en peu de temps, patientez une minute.");
    const message = (await fn(user.id)) ?? undefined;
    refresh();
    return { ok: true, message };
  } catch (err) {
    const e = err as Error & { digest?: string };
    if (e.digest) throw err;
    if (err instanceof z.ZodError) return { ok: false, error: err.issues[0]?.message ?? "Données invalides" };
    return { ok: false, error: e.message || "Action impossible" };
  }
}

export async function requestSupplierSyncAction(supplierId: number): Promise<ActionResult> {
  return run("analyst", async () => {
    const res = await getDb()
      .update(suppliers)
      .set({ syncRequestedAt: sql`now()`, updatedAt: sql`now()` })
      .where(eq(suppliers.id, id.parse(supplierId)))
      .returning({ name: suppliers.name });
    if (!res.length) throw new Error("Fournisseur introuvable.");
    return `Synchronisation de ${res[0].name} demandée : le worker la lance dans la minute.`;
  });
}

const supplierSettingsSchema = z.object({
  supplierId: id,
  isActive: z.boolean(),
  syncFrequencyMinutes: z.coerce.number().int().min(0).max(60 * 24 * 30),
});

export async function updateSupplierSettingsAction(input: z.input<typeof supplierSettingsSchema>): Promise<ActionResult> {
  return run("admin", async () => {
    const d = supplierSettingsSchema.parse(input);
    await getDb()
      .update(suppliers)
      .set({ isActive: d.isActive, syncFrequencyMinutes: d.syncFrequencyMinutes, updatedAt: sql`now()` })
      .where(eq(suppliers.id, d.supplierId));
    return "Paramètres du fournisseur enregistrés.";
  });
}

export async function updateMinMarginAction(value: number): Promise<ActionResult> {
  return run("admin", async () => {
    const v = z.coerce.number().min(0).max(90).parse(value);
    await getDb()
      .insert(settings)
      .values({ key: "pricing.min_margin_percent", value: v })
      .onConflictDoUpdate({ target: settings.key, set: { value: v, updatedAt: sql`now()` } });
    return `Marge minimale fixée à ${v} %.`;
  });
}

/** Accept the proposed product for a supplier item (locked as a manual decision). */
export async function approveSupplierMatchAction(itemId: number): Promise<ActionResult> {
  return run("analyst", async () => {
    const res = await getDb()
      .update(supplierItems)
      .set({ productId: sql`${supplierItems.candidateProductId}`, candidateProductId: null, matchStatus: "manual", matchMethod: "manual", updatedAt: sql`now()` })
      .where(and(eq(supplierItems.id, id.parse(itemId)), isNotNull(supplierItems.candidateProductId)))
      .returning({ id: supplierItems.id });
    if (!res.length) throw new Error("Aucune proposition à valider pour cet article.");
    return "Correspondance validée.";
  });
}

/** Validate at once every "sûre" proposal (same brand, score ≥ 80 %, no doubt, one per product). */
export async function approveSafeSupplierProposalsAction(): Promise<ActionResult> {
  return run("analyst", async () => {
    const { count } = await approveSafeSupplierProposals(getDb());
    if (!count) throw new Error("Aucune proposition sûre à valider.");
    return `${count} article(s) Santé Access lié(s).`;
  });
}

/** Detach / refuse: the item will not be matched automatically again. */
export async function rejectSupplierMatchAction(itemId: number): Promise<ActionResult> {
  return run("analyst", async () => {
    await getDb()
      .update(supplierItems)
      .set({ productId: null, candidateProductId: null, matchStatus: "rejected", matchMethod: "manual", updatedAt: sql`now()` })
      .where(eq(supplierItems.id, id.parse(itemId)));
    return "Article marqué sans équivalent.";
  });
}

/** From the pricing board: link a product to the supplier article with this code (e.g. "1010408"). */
export async function linkSupplierCodeAction(productId: number, code: string): Promise<ActionResult> {
  return run("analyst", async () => {
    const pid = id.parse(productId);
    const c = z.string().trim().min(1, "Indiquez le code de l’article.").max(64).parse(code);
    const res = await getDb()
      .update(supplierItems)
      .set({ productId: pid, candidateProductId: null, matchStatus: "manual", matchMethod: "manual", matchConfidence: 1, updatedAt: sql`now()` })
      .where(and(sql`upper(${supplierItems.code}) = upper(${c})`, eq(supplierItems.status, "active")))
      .returning({ title: supplierItems.title });
    if (!res.length) throw new Error(`Aucun article fournisseur actif avec le code ${c}.`);
    return `Article ${c} (${res[0].title}) lié au produit.`;
  });
}

/** Attach a supplier item to a product given by id, slug or product URL. */
export async function assignSupplierItemAction(itemId: number, target: string): Promise<ActionResult> {
  return run("analyst", async () => {
    const iid = id.parse(itemId);
    const t = z.string().trim().min(1).max(300).parse(target);
    const slug = t.replace(/^.*\/produit\//, "").replace(/[?#].*$/, "");
    const res = await getDb().execute<{ id: number }>(
      /^\d+$/.test(slug) ? sql`select id from products where id = ${Number(slug)} and merged_into_id is null` : sql`select id from products where slug = ${slug} and merged_into_id is null`,
    );
    const pid = res.rows[0]?.id;
    if (!pid) throw new Error("Produit introuvable (indiquez son identifiant, son slug ou l’URL de sa fiche).");
    await getDb()
      .update(supplierItems)
      .set({ productId: pid, candidateProductId: null, matchStatus: "manual", matchMethod: "manual", matchConfidence: 1, updatedAt: sql`now()` })
      .where(eq(supplierItems.id, iid));
    return "Article rattaché au produit.";
  });
}

/** From the pricing board: the VeraPara product and the competitors' product are the same item. */
export async function mergeOwnDuplicateAction(candidateId: number): Promise<ActionResult> {
  return run("analyst", async (userId) => {
    await mergeOwnDuplicate(getDb(), id.parse(candidateId), userId);
    return "Produits fusionnés : les prix des concurrents sont maintenant rattachés au produit VeraPara.";
  });
}

/** From the pricing board: not the same item; this pair is never proposed again. */
export async function rejectOwnDuplicateAction(candidateId: number): Promise<ActionResult> {
  return run("analyst", async (userId) => {
    await rejectOwnDuplicate(getDb(), id.parse(candidateId), userId);
    return "Noté : ces deux produits sont différents.";
  });
}
