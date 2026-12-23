import { eq, sql } from "drizzle-orm";
import { evaluatePriceAlerts } from "../alerts";
import type { Database } from "../db/client";
import { merchants, scrapingJobItems, scrapingJobs, type Merchant, type ScrapingJob } from "../db/schema";
import { Matcher, refreshProductAggregates, refreshTaxonomyCounts } from "../matching/engine";
import { autoResolveMatches } from "../matching/auto-review";
import { assignLines } from "../matching/line-store";
import { resolveVeraParaSupplierItems } from "../suppliers/vera-resolve";
import { findOwnDuplicates } from "../matching/own-duplicates";
import { hostAllowed } from "../security/url";
import { getAdapter } from "./adapters";
import { BlockedError, DisallowedError, HttpClient } from "./http";
import { JobLogger } from "./logger";
import { markOfferFailed, markOfferGone, persistOffer } from "./persist";
import type { AdapterContext, DiscoveredItem, MerchantAdapter, ScrapedOffer } from "./types";

const BATCH = 20;
/** Do not mark products as missing if discovery found fewer than this share of known offers. */
const MISSING_SAFETY_RATIO = 0.6;

class JobControl {
  stopped: "paused" | "cancelled" | null = null;
  constructor(readonly controller: AbortController) {}
}

type Counters = { processed: number; succeeded: number; failed: number; skipped: number; newOffers: number; priceChanges: number };

export interface RunOptions {
  workerId: string;
  verbose?: boolean;
}

export async function runJob(db: Database, job: ScrapingJob, opts: RunOptions): Promise<ScrapingJob["status"]> {
  const t0 = Date.now();
  const merchant = job.merchantId ? (await db.select().from(merchants).where(eq(merchants.id, job.merchantId)))[0] : null;
  const logger = new JobLogger(db, job.id, merchant?.id ?? null, { verbose: opts.verbose });
  const control = new JobControl(new AbortController());

  // Heartbeat + pause/cancel detection.
  const heartbeat = setInterval(async () => {
    try {
      const [row] = await db
        .update(scrapingJobs)
        .set({ heartbeatAt: sql`now()` })
        .where(eq(scrapingJobs.id, job.id))
        .returning({ status: scrapingJobs.status });
      if (row && (row.status === "paused" || row.status === "cancelled")) {
        control.stopped = row.status;
        control.controller.abort(new Error(`Job ${row.status}`));
      }
    } catch {
      /* transient db error: next beat will retry */
    }
  }, 15_000);

  try {
    if (job.type === "match") {
      await runMatchJob(db, job, merchant, logger);
      await finish(db, job, "completed", t0);
      return "completed";
    }
    if (!merchant) throw new Error("Job sans marchand");
    if (!merchant.isActive) throw new Error(`Marchand ${merchant.name} désactivé`);

    const adapter = getAdapter(merchant.adapterKey);
    const http = new HttpClient({
      allowedHosts: merchant.allowedHosts,
      requestDelayMs: merchant.requestDelayMs,
      maxConcurrency: merchant.maxConcurrency,
      signal: control.controller.signal,
      onRetry: ({ url, attempt, reason, waitMs }) =>
        logger.log("warn", `Nouvelle tentative ${attempt} dans ${Math.round(waitMs / 1000)} s (${reason})`, { url }),
    });
    const ctx: AdapterContext = {
      http,
      baseUrl: merchant.baseUrl,
      log: logger.log,
      signal: control.controller.signal,
      limit: job.options.limit,
    };
    logger.log("info", `Démarrage ${labelType(job.type)} — ${merchant.name} — source : ${adapter.source}`);
    if (adapter.unsupportedFields?.length) logger.log("warn", `Champs non disponibles pour ce site : ${adapter.unsupportedFields.join(", ")}`);

    if (job.phase === "pending" || job.phase === "discovery") {
      await db.update(scrapingJobs).set({ phase: "discovery" }).where(eq(scrapingJobs.id, job.id));
      const discovered = await discoverItems(db, job, merchant, adapter, ctx, logger);
      logger.log("info", `${discovered} élément(s) à traiter`);
      await db.update(scrapingJobs).set({ phase: "extraction", discoveredCount: discovered }).where(eq(scrapingJobs.id, job.id));
    } else {
      logger.log("info", `Reprise du job à la phase « ${job.phase} »`);
    }

    // Resume: items left "processing" by a crashed worker go back to the queue.
    await db.execute(sql`update scraping_job_items set status = 'pending' where job_id = ${job.id} and status = 'processing'`);

    const matcher = new Matcher(db);
    const touched = new Set<number>();
    const totals: Counters = { processed: 0, succeeded: 0, failed: 0, skipped: 0, newOffers: 0, priceChanges: 0 };

    for (;;) {
      if (control.stopped) break;
      const claimed = await db.execute<{ id: number; url: string; external_id: string | null; payload: ScrapedOffer | null }>(sql`
        update scraping_job_items set status = 'processing', attempts = attempts + 1
        where id in (select id from scraping_job_items where job_id = ${job.id} and status = 'pending' order by id limit ${BATCH} for update skip locked)
        returning id, url, external_id, payload`);
      if (!claimed.rows.length) break;
      const batch: Counters = { processed: 0, succeeded: 0, failed: 0, skipped: 0, newOffers: 0, priceChanges: 0 };
      const queue = [...claimed.rows];
      await Promise.all(
        Array.from({ length: Math.max(1, merchant.maxConcurrency) }, async () => {
          while (queue.length && !control.stopped) {
            const row = queue.shift()!;
            await processItem(db, merchant, adapter, ctx, matcher, job, row, batch, touched, logger, control);
          }
        }),
      );
      // Items not handled because of pause/cancel go back to pending for a later resume.
      if (control.stopped) {
        await db.execute(sql`update scraping_job_items set status = 'pending' where job_id = ${job.id} and status = 'processing'`);
      }
      for (const k of Object.keys(totals) as (keyof Counters)[]) totals[k] += batch[k];
      await db.execute(sql`
        update scraping_jobs set
          processed_count = processed_count + ${batch.processed},
          succeeded_count = succeeded_count + ${batch.succeeded},
          failed_count = failed_count + ${batch.failed},
          skipped_count = skipped_count + ${batch.skipped},
          new_offers_count = new_offers_count + ${batch.newOffers},
          price_changes_count = price_changes_count + ${batch.priceChanges},
          heartbeat_at = now(), updated_at = now()
        where id = ${job.id}`);
      if (touched.size >= 200) {
        await refreshProductAggregates(db, [...touched, ...matcher.touchedProducts]);
        touched.clear();
        matcher.touchedProducts.clear();
      }
    }

    await refreshProductAggregates(db, [...touched, ...matcher.touchedProducts]);

    if (control.stopped) {
      logger.log("warn", control.stopped === "paused" ? "Job mis en pause" : "Job annulé");
      await logger.flush();
      if (control.stopped === "cancelled") await finish(db, job, "cancelled", t0);
      return control.stopped;
    }

    await db.update(scrapingJobs).set({ phase: "finalize" }).where(eq(scrapingJobs.id, job.id));
    const [fresh] = await db.select().from(scrapingJobs).where(eq(scrapingJobs.id, job.id));
    let missing = 0;
    const discoveryWasComplete = !job.options.limit && !job.options.urls?.length && !job.options.urlPattern;
    if ((job.type === "full" || (job.type === "prices" && adapter.priceStrategy === "rediscover")) && discoveryWasComplete) {
      missing = await markMissing(db, merchant, fresh, logger);
    }
    // Validate the obvious match proposals so the review queue keeps only real doubts.
    try {
      const auto = await autoResolveMatches(db);
      if (auto.approved.length || auto.rejected.length)
        logger.log("info", `Correspondances : ${auto.approved.length} validée(s), ${auto.rejected.length} refusée(s) automatiquement`);
    } catch (err) {
      logger.log("warn", `Validation automatique des correspondances impossible : ${(err as Error).message}`);
    }
    if (job.type === "full") {
      // New listings may be a VeraPara product under another name: merge the certain cases, propose the rest on /admin/tarifs.
      try {
        const dup = await findOwnDuplicates(db, { autoMerge: true });
        if (dup.merged.length || dup.proposed) logger.log("info", `Doublons VeraPara : ${dup.merged.length} fusion(s), ${dup.proposed} proposition(s)`);
      } catch (err) {
        logger.log("warn", `Recherche des doublons VeraPara impossible : ${(err as Error).message}`);
      }
      // Place new VeraPara products in their range (existing ranges only: new ones are detected from /admin/gammes).
      // New VeraPara products: find their Santé Access article.
      try {
        const v = await resolveVeraParaSupplierItems(db);
        if (v.linked.length || v.proposed.length) logger.log("info", `Santé Access : ${v.linked.length} article(s) lié(s), ${v.proposed.length} proposé(s)`);
      } catch (err) {
        logger.log("warn", `Liaison Santé Access impossible : ${(err as Error).message}`);
      }
      try {
        await assignLines(db);
      } catch (err) {
        logger.log("warn", `Classement par gamme impossible : ${(err as Error).message}`);
      }
    }
    await refreshTaxonomyCounts(db);
    const alerts = await evaluatePriceAlerts(db);
    if (alerts) logger.log("info", `${alerts} alerte(s) de prix déclenchée(s)`);

    const durationMs = Date.now() - t0;
    await db
      .update(merchants)
      .set({
        // Partial runs (limit, URL list, URL filter) don't count as catalogue
        // syncs: otherwise the scheduler would postpone the real ones.
        ...(job.type === "full" && discoveryWasComplete ? { lastSyncAt: sql`now()`, lastSyncDurationMs: durationMs } : {}),
        ...(discoveryWasComplete ? { lastPriceSyncAt: sql`now()` } : {}),
        connectionStatus: fresh.failedCount > Math.max(5, fresh.processedCount * 0.2) ? "degraded" : "ok",
        connectionMessage:
          fresh.failedCount > Math.max(5, fresh.processedCount * 0.2)
            ? `${fresh.failedCount} échecs sur ${fresh.processedCount} pages lors de la dernière synchronisation`
            : null,
        updatedAt: sql`now()`,
      })
      .where(eq(merchants.id, merchant.id));
    await db.update(scrapingJobs).set({ missingCount: missing }).where(eq(scrapingJobs.id, job.id));
    logger.log(
      "info",
      `Terminé en ${Math.round(durationMs / 1000)} s : ${totals.succeeded} réussis, ${totals.failed} échecs, ${totals.skipped} ignorés, ` +
        `${totals.newOffers} nouvelles offres, ${totals.priceChanges} changements de prix, ${missing} produits disparus, ${http.requestCount} requêtes`,
    );
    await logger.flush();
    await finish(db, job, "completed", t0);
    return "completed";
  } catch (err) {
    const e = err as Error;
    if (control.stopped) {
      await logger.flush();
      if (control.stopped === "cancelled") await finish(db, job, "cancelled", t0);
      return control.stopped;
    }
    const blocked = err instanceof BlockedError;
    // Drizzle wraps driver errors ("Failed query: <sql>"); the useful message is in `cause`.
    const cause = e.cause instanceof Error ? e.cause.message : null;
    const message = cause ? `${cause} (${e.message.slice(0, 160)}…)` : e.message;
    logger.log("error", blocked ? `Site bloqué : ${message}` : `Échec du job : ${message}`, { stack: e.stack?.split("\n").slice(0, 4).join(" | ") });
    await logger.flush();
    if (merchant) {
      await db
        .update(merchants)
        .set({ connectionStatus: blocked ? "blocked" : "error", connectionMessage: message.slice(0, 500), updatedAt: sql`now()` })
        .where(eq(merchants.id, merchant.id));
    }
    await finish(db, job, "failed", t0, message);
    return "failed";
  } finally {
    clearInterval(heartbeat);
  }
}

async function finish(db: Database, job: ScrapingJob, status: "completed" | "failed" | "cancelled", t0: number, error?: string) {
  await db
    .update(scrapingJobs)
    .set({ status, finishedAt: sql`now()`, durationMs: Date.now() - t0, error: error?.slice(0, 2000) ?? null, updatedAt: sql`now()` })
    .where(eq(scrapingJobs.id, job.id));
}

function labelType(t: ScrapingJob["type"]) {
  return { full: "synchronisation complète", prices: "mise à jour des prix", retry_failed: "nouvelle tentative des échecs", match: "rapprochement" }[t];
}

async function insertItems(db: Database, jobId: number, items: DiscoveredItem[]) {
  if (!items.length) return;
  await db
    .insert(scrapingJobItems)
    .values(items.map((i) => ({ jobId, url: i.url, externalId: i.externalId?.slice(0, 512) ?? null, payload: i.payload ?? null })))
    .onConflictDoNothing();
}

async function discoverItems(
  db: Database,
  job: ScrapingJob,
  merchant: Merchant,
  adapter: MerchantAdapter,
  ctx: AdapterContext,
  logger: JobLogger,
): Promise<number> {
  let buffer: DiscoveredItem[] = [];
  let count = 0;
  const flush = async () => {
    await insertItems(db, job.id, buffer);
    count += buffer.length;
    buffer = [];
    await db.update(scrapingJobs).set({ discoveredCount: count, heartbeatAt: sql`now()` }).where(eq(scrapingJobs.id, job.id));
  };
  const push = async (it: DiscoveredItem) => {
    if (!hostAllowed(new URL(it.url).hostname, merchant.allowedHosts)) {
      logger.log("warn", "URL hors domaine ignorée", { url: it.url });
      return;
    }
    buffer.push(it);
    if (buffer.length >= 500) await flush();
  };

  if (job.options.urls?.length) {
    for (const url of job.options.urls) await push({ url });
  } else if (job.type === "full" || (job.type === "prices" && adapter.priceStrategy === "rediscover")) {
    const pattern = job.options.urlPattern ? new RegExp(job.options.urlPattern.slice(0, 200), "i") : null;
    // With a filter the limit applies to matching URLs, so the adapter must not stop early.
    for await (const it of adapter.discover(pattern ? { ...ctx, limit: undefined } : ctx)) {
      if (pattern && !pattern.test(it.url)) continue;
      await push(it);
      if (pattern && ctx.limit && count + buffer.length >= ctx.limit) break;
    }
  } else if (job.type === "prices") {
    const rows = await db.execute<{ url: string; external_id: string | null }>(sql`
      select url, external_id from merchant_offers where merchant_id = ${merchant.id} and status in ('active', 'error', 'missing')
      order by last_checked_at nulls first ${job.options.limit ? sql`limit ${job.options.limit}` : sql``}`);
    for (const r of rows.rows) await push({ url: r.url, externalId: r.external_id });
  } else if (job.type === "retry_failed") {
    const rows = await db.execute<{ url: string }>(sql`
      select url from merchant_offers where merchant_id = ${merchant.id} and (status = 'error' or fail_count > 0)
      union
      select i.url from scraping_job_items i
      join scraping_jobs j on j.id = i.job_id
      where j.merchant_id = ${merchant.id} and i.status = 'failed'
        and j.id = (select max(id) from scraping_jobs where merchant_id = ${merchant.id} and type <> 'retry_failed' and id <> ${job.id})`);
    for (const r of rows.rows) await push({ url: r.url });
  }
  await flush();
  if (count === 0 && job.type === "full") logger.log("warn", "Aucun produit découvert : vérifier le sitemap ou l'accessibilité du site");
  return count;
}

async function processItem(
  db: Database,
  merchant: Merchant,
  adapter: MerchantAdapter,
  ctx: AdapterContext,
  matcher: Matcher,
  job: ScrapingJob,
  row: { id: number; url: string; external_id: string | null; payload: ScrapedOffer | null },
  c: Counters,
  touched: Set<number>,
  logger: JobLogger,
  control: JobControl,
) {
  const done = async (status: "done" | "failed" | "skipped", error?: string) => {
    await db.execute(sql`update scraping_job_items set status = ${status}::job_item_status, error = ${error?.slice(0, 500) ?? null}, processed_at = now() where id = ${row.id}`);
  };
  try {
    const result = await adapter.extract(ctx, { url: row.url, externalId: row.external_id, payload: row.payload });
    c.processed++;
    if (result.kind === "gone") {
      for (const pid of await markOfferGone(db, merchant.id, row.url, result.reason)) touched.add(pid);
      c.skipped++;
      await done("done", result.reason);
      return;
    }
    if (result.kind === "skip") {
      c.skipped++;
      await done("skipped", result.reason);
      return;
    }
    const offer = result.offer;
    if (!hostAllowed(new URL(offer.url).hostname, merchant.allowedHosts)) throw new Error(`URL d'offre hors domaine : ${offer.url}`);
    if (offer.priceMillimes === null) logger.log("warn", "Prix introuvable", { url: row.url });
    const saved = await persistOffer(db, merchant.id, offer);
    if (saved.isNew) c.newOffers++;
    else if (saved.priceChanged) c.priceChanges++;
    if (saved.productId) touched.add(saved.productId);
    if (!job.options.skipMatching && (saved.isNew || saved.titleChanged || !saved.productId)) {
      const m = await matcher.matchOffer(saved.offerId, { force: saved.titleChanged && !saved.isNew });
      if (m) touched.add(m.productId);
    }
    c.succeeded++;
    await done("done");
  } catch (err) {
    if (control.stopped) return;
    if (err instanceof BlockedError) throw err;
    const e = err as Error;
    if (err instanceof DisallowedError) {
      c.processed++;
      c.skipped++;
      await done("skipped", "robots.txt");
      return;
    }
    c.processed++;
    c.failed++;
    logger.log("error", e.message, { url: row.url });
    await markOfferFailed(db, merchant.id, row.url, e.message);
    await done("failed", e.message);
  }
}

async function markMissing(db: Database, merchant: Merchant, job: ScrapingJob, logger: JobLogger): Promise<number> {
  const active = await db.execute<{ n: number }>(sql`select count(*)::int as n from merchant_offers where merchant_id = ${merchant.id} and status = 'active'`);
  const known = active.rows[0]?.n ?? 0;
  if (known > 20 && job.discoveredCount < known * MISSING_SAFETY_RATIO) {
    logger.log(
      "warn",
      `Découverte incomplète (${job.discoveredCount} / ${known} offres connues) : détection des produits disparus ignorée par sécurité`,
    );
    return 0;
  }
  const res = await db.execute<{ id: number; product_id: number | null; price_millimes: number | null }>(sql`
    update merchant_offers set status = 'missing', is_available = false, updated_at = now()
    where merchant_id = ${merchant.id} and status = 'active' and last_seen_at < ${job.startedAt ?? new Date()}
    returning id, product_id, price_millimes`);
  for (const r of res.rows) {
    await db.execute(sql`insert into price_history (offer_id, product_id, merchant_id, price_millimes, is_available) values (${r.id}, ${r.product_id}, ${merchant.id}, ${r.price_millimes}, false)`);
  }
  await refreshProductAggregates(db, res.rows.map((r) => r.product_id).filter((x): x is number => x !== null));
  if (res.rows.length) logger.log("info", `${res.rows.length} offre(s) absente(s) du catalogue marquée(s) indisponible(s)`);
  return res.rows.length;
}

async function runMatchJob(db: Database, job: ScrapingJob, merchant: Merchant | null, logger: JobLogger) {
  const matcher = new Matcher(db);
  logger.log("info", `Rapprochement des produits${merchant ? ` — ${merchant.name}` : ""}`);
  const stats = await matcher.matchPending({
    merchantId: merchant?.id,
    limit: job.options.limit,
    onProgress: (n) => logger.log("info", `${n} offres rapprochées`),
  });
  await refreshProductAggregates(db, matcher.touchedProducts);
  await refreshTaxonomyCounts(db);
  await db.update(scrapingJobs).set({ processedCount: stats.processed, succeededCount: stats.auto, skippedCount: stats.skipped }).where(eq(scrapingJobs.id, job.id));
  logger.log("info", `Rapprochement terminé : ${stats.processed} offres, ${stats.created} nouveaux produits, ${stats.pending_review} à vérifier`);
  await logger.flush();
}
