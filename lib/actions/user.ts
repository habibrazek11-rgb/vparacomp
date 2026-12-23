"use server";

import { and, eq, sql } from "drizzle-orm";
import { refresh } from "next/cache";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { favorites, priceAlerts, products } from "@/lib/db/schema";
import { tndInputToMillimes } from "@/lib/money";
import { rateLimit } from "@/lib/security/rate-limit";

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string; needsLogin?: boolean };

const productId = z.coerce.number().int().positive();

async function authed() {
  const user = await getCurrentUser();
  if (!user) return null;
  const limited = await rateLimit("user-action", String(user.id), 120, 60);
  return limited.ok ? user : "limited";
}

async function productExists(id: number) {
  const [p] = await getDb().select({ id: products.id }).from(products).where(eq(products.id, id)).limit(1);
  return Boolean(p);
}

export async function toggleFavoriteAction(rawId: number): Promise<Result<{ favorite: boolean }>> {
  const user = await authed();
  if (!user) return { ok: false, error: "Connectez-vous pour enregistrer vos favoris.", needsLogin: true };
  if (user === "limited") return { ok: false, error: "Trop de requêtes, réessayez dans un instant." };
  const parsed = productId.safeParse(rawId);
  if (!parsed.success || !(await productExists(parsed.data))) return { ok: false, error: "Produit introuvable." };
  const db = getDb();
  const removed = await db
    .delete(favorites)
    .where(and(eq(favorites.userId, user.id), eq(favorites.productId, parsed.data)))
    .returning({ productId: favorites.productId });
  if (!removed.length) await db.insert(favorites).values({ userId: user.id, productId: parsed.data }).onConflictDoNothing();
  refresh();
  return { ok: true, favorite: !removed.length };
}

const alertSchema = z.object({
  productId,
  target: z.string().trim().min(1, "Indiquez un prix").max(12),
});

export async function setPriceAlertAction(input: { productId: number; target: string }): Promise<Result<{ targetMillimes: number }>> {
  const user = await authed();
  if (!user) return { ok: false, error: "Connectez-vous pour créer une alerte.", needsLogin: true };
  if (user === "limited") return { ok: false, error: "Trop de requêtes, réessayez dans un instant." };
  const parsed = alertSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Données invalides" };
  const target = tndInputToMillimes(parsed.data.target);
  if (target === null || target <= 0 || target > 10_000_000) return { ok: false, error: "Prix cible invalide (ex. 42,500)." };
  if (!(await productExists(parsed.data.productId))) return { ok: false, error: "Produit introuvable." };
  const db = getDb();
  const [{ n }] = (await db.execute<{ n: number }>(sql`select count(*)::int as n from price_alerts where user_id = ${user.id} and is_active`)).rows;
  if (n >= 200) return { ok: false, error: "Limite de 200 alertes actives atteinte." };
  await db
    .insert(priceAlerts)
    .values({ userId: user.id, productId: parsed.data.productId, targetPriceMillimes: target })
    .onConflictDoUpdate({
      target: [priceAlerts.userId, priceAlerts.productId],
      set: { targetPriceMillimes: target, isActive: true, triggeredAt: null, triggeredPriceMillimes: null, triggeredMerchantId: null, seenAt: null, updatedAt: sql`now()` },
    });
  refresh();
  return { ok: true, targetMillimes: target };
}

export async function deletePriceAlertAction(rawProductId: number): Promise<Result> {
  const user = await authed();
  if (!user) return { ok: false, error: "Session expirée.", needsLogin: true };
  if (user === "limited") return { ok: false, error: "Trop de requêtes, réessayez dans un instant." };
  const parsed = productId.safeParse(rawProductId);
  if (!parsed.success) return { ok: false, error: "Alerte introuvable." };
  await getDb()
    .delete(priceAlerts)
    .where(and(eq(priceAlerts.userId, user.id), eq(priceAlerts.productId, parsed.data)));
  refresh();
  return { ok: true };
}

export async function markAlertsSeenAction(): Promise<Result> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "Session expirée.", needsLogin: true };
  await getDb().execute(sql`update price_alerts set seen_at = now() where user_id = ${user.id} and triggered_at is not null and seen_at is null`);
  refresh();
  return { ok: true };
}
