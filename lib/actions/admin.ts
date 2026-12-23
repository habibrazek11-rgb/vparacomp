"use server";

import { autoResolveMatches } from "@/lib/matching/auto-review";
import { mergePairs } from "@/lib/matching/product-merge";
import { getDuplicateCandidates } from "@/lib/queries/admin";
import { eq, sql } from "drizzle-orm";
import { refresh, revalidateTag } from "next/cache";
import { z } from "zod";
import { requireRole } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { merchants, settings } from "@/lib/db/schema";
import { enqueueAllMerchants, enqueueJob, setJobStatus } from "@/lib/jobs/queue";
import { approveCandidate, detachOffer, mergeProducts, moveOfferToProduct, rejectCandidate } from "@/lib/matching/engine";
import { tndInputToMillimes } from "@/lib/money";
import { rateLimit } from "@/lib/security/rate-limit";

/**
 * Administration actions. Every action re-validates the session and role
 * against the database (requireRole), validates its input with Zod, and is
 * rate-limited. Jobs are only *queued* here: the worker process runs them.
 * Nothing here ever changes a price on VeraPara itself.
 */

export type ActionResult = { ok: true; message?: string } | { ok: false; error: string };

const id = z.coerce.number().int().positive();

async function guard(role: "analyst" | "admin") {
  const user = await requireRole(role);
  const limited = await rateLimit("admin-action", String(user.id), 240, 60);
  if (!limited.ok) throw new Error("Trop d’actions en peu de temps, patientez une minute.");
  return user;
}

async function run(role: "analyst" | "admin", fn: (userId: number) => Promise<string | void>, opts: { catalog?: boolean } = {}): Promise<ActionResult> {
  try {
    const user = await guard(role);
    const message = (await fn(user.id)) ?? undefined;
    if (opts.catalog) revalidateTag("catalog", "max");
    refresh();
    return { ok: true, message };
  } catch (err) {
    const e = err as Error & { digest?: string };
    if (e.digest) throw err; // forbidden()/redirect() from requireRole
    if (err instanceof z.ZodError) return { ok: false, error: err.issues[0]?.message ?? "Données invalides" };
    return { ok: false, error: e.message || "Action impossible" };
  }
}

/* ------------------------------ Scraping ------------------------------ */

const jobTypeSchema = z.enum(["full", "prices", "retry_failed"]);

export async function startMerchantSyncAction(merchantId: number, type: "full" | "prices" | "retry_failed"): Promise<ActionResult> {
  return run("analyst", async (uid) => {
    const mid = id.parse(merchantId);
    const t = jobTypeSchema.parse(type);
    const { job, created } = await enqueueJob(getDb(), { merchantId: mid, type: t, triggeredBy: `admin:${uid}` });
    return created ? `Tâche #${job.id} ajoutée à la file d’attente.` : `Une tâche équivalente est déjà en cours (#${job.id}).`;
  });
}

export async function syncAllAction(type: "full" | "prices"): Promise<ActionResult> {
  return run("analyst", async (uid) => {
    const t = z.enum(["full", "prices"]).parse(type);
    const res = await enqueueAllMerchants(getDb(), t, `admin:${uid}`);
    const created = res.filter((r) => r.created).length;
    return `${created} tâche(s) ajoutée(s), ${res.length - created} déjà en cours.`;
  });
}

export async function enqueueMatchingAction(): Promise<ActionResult> {
  return run("analyst", async (uid) => {
    const { job, created } = await enqueueJob(getDb(), { merchantId: null, type: "match", triggeredBy: `admin:${uid}` });
    return created ? `Rapprochement #${job.id} en file d’attente.` : `Rapprochement déjà en cours (#${job.id}).`;
  });
}

/** Validate the obvious proposals and refuse the clearly different ones (see lib/matching/auto-review.ts). */
export async function autoReviewMatchesAction(): Promise<ActionResult> {
  return run(
    "analyst",
    async () => {
      const r = await autoResolveMatches(getDb());
      return `${r.approved.length} correspondance(s) évidente(s) validée(s), ${r.rejected.length} refusée(s) (contenances différentes).`;
    },
    { catalog: true },
  );
}

/** Merge the certain duplicates of both lists (see lib/matching/product-merge.ts). */
export async function mergeCertainDuplicatesAction(): Promise<ActionResult> {
  return run(
    "analyst",
    async (uid) => {
      const db = getDb();
      const own = await db.execute<{ own_product_id: number; other_product_id: number }>(
        sql`select own_product_id, other_product_id from own_duplicate_candidates where status = 'pending' order by score desc`,
      );
      const r1 = await mergePairs(db, own.rows.map((r) => ({ a: r.own_product_id, b: r.other_product_id, target: r.own_product_id })), { reviewerId: uid });
      const pairs = await getDuplicateCandidates(20000, 0.5);
      const r2 = await mergePairs(db, pairs.map((p) => ({ a: p.a_id, b: p.b_id })), { reviewerId: uid });
      await db.execute(sql`delete from own_duplicate_candidates d using products p where p.id in (d.own_product_id, d.other_product_id) and p.merged_into_id is not null`);
      return `${r1.merged + r2.merged} doublon(s) certain(s) fusionné(s) ; les autres restent à vérifier.`;
    },
    { catalog: true },
  );
}

export async function setJobStatusAction(jobId: number, status: "paused" | "cancelled" | "queued"): Promise<ActionResult> {
  return run("analyst", async () => {
    const job = await setJobStatus(getDb(), id.parse(jobId), z.enum(["paused", "cancelled", "queued"]).parse(status));
    if (!job) throw new Error("Transition impossible pour cette tâche dans son état actuel.");
    return { paused: "Tâche mise en pause.", cancelled: "Tâche annulée.", queued: "Tâche relancée (reprise là où elle s’était arrêtée)." }[status];
  });
}

const merchantSettingsSchema = z.object({
  merchantId: id,
  isActive: z.boolean(),
  syncFrequencyMinutes: z.coerce.number().int().min(0).max(60 * 24 * 30),
  priceSyncFrequencyMinutes: z.coerce.number().int().min(0).max(60 * 24 * 30),
  requestDelayMs: z.coerce.number().int().min(500, "500 ms minimum entre deux requêtes").max(60_000),
  maxConcurrency: z.coerce.number().int().min(1).max(4),
  shippingFee: z.string().trim().max(12),
  freeShippingThreshold: z.string().trim().max(12),
  shippingSource: z.string().trim().max(300),
});

export async function updateMerchantSettingsAction(input: z.input<typeof merchantSettingsSchema>): Promise<ActionResult> {
  return run(
    "admin",
    async () => {
      const d = merchantSettingsSchema.parse(input);
      const fee = d.shippingFee ? tndInputToMillimes(d.shippingFee) : null;
      const threshold = d.freeShippingThreshold ? tndInputToMillimes(d.freeShippingThreshold) : null;
      if (d.shippingFee && fee === null) throw new Error("Frais de livraison invalides (ex. 7,000).");
      if (d.freeShippingThreshold && threshold === null) throw new Error("Seuil de livraison offerte invalide.");
      if (fee !== null && !d.shippingSource) throw new Error("Indiquez la source vérifiée des frais de livraison (page CGV, etc.).");
      await getDb()
        .update(merchants)
        .set({
          isActive: d.isActive,
          syncFrequencyMinutes: d.syncFrequencyMinutes,
          priceSyncFrequencyMinutes: d.priceSyncFrequencyMinutes,
          requestDelayMs: d.requestDelayMs,
          maxConcurrency: d.maxConcurrency,
          shippingFeeMillimes: fee,
          freeShippingThresholdMillimes: fee === null ? null : threshold,
          shippingVerifiedAt: fee === null ? null : sql`now()`,
          shippingSource: fee === null ? null : d.shippingSource,
          updatedAt: sql`now()`,
        })
        .where(eq(merchants.id, d.merchantId));
      return "Paramètres du marchand enregistrés.";
    },
    { catalog: true },
  );
}

const settingsSchema = z.object({
  undercutPercent: z.coerce.number().min(0).max(50),
  roundingMillimes: z.coerce.number().int().min(1).max(10_000),
  raiseGapPercent: z.coerce.number().min(0).max(100),
  staleAfterHours: z.coerce.number().int().min(1).max(24 * 60),
  autoThreshold: z.coerce.number().min(0.8).max(1),
  reviewThreshold: z.coerce.number().min(0.5).max(0.99),
  schedulerEnabled: z.boolean(),
});

export async function updateSettingsAction(input: z.input<typeof settingsSchema>): Promise<ActionResult> {
  return run(
    "admin",
    async () => {
      const d = settingsSchema.parse(input);
      if (d.reviewThreshold >= d.autoThreshold) throw new Error("Le seuil de revue doit être inférieur au seuil automatique.");
      const values: Record<string, unknown> = {
        "pricing.undercut_percent": d.undercutPercent,
        "pricing.rounding_millimes": d.roundingMillimes,
        "pricing.raise_gap_percent": d.raiseGapPercent,
        "offers.stale_after_hours": d.staleAfterHours,
        "matching.auto_threshold": d.autoThreshold,
        "matching.review_threshold": d.reviewThreshold,
        "scheduler.enabled": d.schedulerEnabled,
      };
      const db = getDb();
      for (const [key, value] of Object.entries(values)) {
        await db
          .insert(settings)
          .values({ key, value })
          .onConflictDoUpdate({ target: settings.key, set: { value, updatedAt: sql`now()` } });
      }
      revalidateTag("settings", "max");
      return "Paramètres enregistrés.";
    },
    { catalog: true },
  );
}

/* ------------------------------ Matching ------------------------------ */

export async function approveMatchAction(matchId: number): Promise<ActionResult> {
  return run("analyst", async (uid) => void (await approveCandidate(getDb(), id.parse(matchId), uid)), { catalog: true });
}

export async function rejectMatchAction(matchId: number): Promise<ActionResult> {
  return run("analyst", async (uid) => void (await rejectCandidate(getDb(), id.parse(matchId), uid)), { catalog: true });
}

export async function detachOfferAction(offerId: number): Promise<ActionResult> {
  return run("analyst", async () => {
    await detachOffer(getDb(), id.parse(offerId));
    return "Offre détachée dans un nouveau produit.";
  }, { catalog: true });
}

/** Move an offer to a product given by id or by its slug / URL. */
export async function moveOfferAction(offerId: number, target: string): Promise<ActionResult> {
  return run("analyst", async (uid) => {
    const oid = id.parse(offerId);
    const t = z.string().trim().min(1).max(300).parse(target);
    const slug = t.replace(/^.*\/produit\//, "").replace(/[?#].*$/, "");
    const res = await getDb().execute<{ id: number }>(
      /^\d+$/.test(slug) ? sql`select id from products where id = ${Number(slug)} and merged_into_id is null` : sql`select id from products where slug = ${slug} and merged_into_id is null`,
    );
    const pid = res.rows[0]?.id;
    if (!pid) throw new Error("Produit cible introuvable (indiquez son identifiant, son slug ou l’URL de sa fiche).");
    await moveOfferToProduct(getDb(), oid, pid, uid);
    return "Offre rattachée au produit.";
  }, { catalog: true });
}

export async function mergeProductsAction(sourceId: number, targetId: number): Promise<ActionResult> {
  return run("analyst", async (uid) => {
    const s = id.parse(sourceId);
    const t = id.parse(targetId);
    await mergeProducts(getDb(), s, t, uid);
    return "Produits fusionnés.";
  }, { catalog: true });
}

export async function dismissDuplicateAction(aId: number, bId: number): Promise<ActionResult> {
  return run("analyst", async () => {
    const a = id.parse(aId);
    const b = id.parse(bId);
    const key = `${Math.min(a, b)}-${Math.max(a, b)}`;
    // Keep the most recent 5 000 dismissals.
    await getDb().execute(sql`
      insert into settings (key, value, description) values ('duplicates.dismissed', ${JSON.stringify([key])}::jsonb, 'Paires de produits marquées comme distinctes')
      on conflict (key) do update set value = (
        select coalesce(jsonb_agg(v), '[]'::jsonb) from (
          select v from jsonb_array_elements_text(
            case when jsonb_typeof(settings.value) = 'array' then settings.value else '[]'::jsonb end || ${JSON.stringify([key])}::jsonb
          ) with ordinality as t(v, n)
          group by v order by max(n) desc limit 5000
        ) s
      ), updated_at = now()`);
  });
}
