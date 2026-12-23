import { and, eq, inArray, sql } from "drizzle-orm";
import type { Database } from "../db/client";
import { settings, supplierItems, supplierPriceHistory, suppliers, type Supplier } from "../db/schema";
import { normalizeText } from "../text/normalize";
import { matchSupplierItems, type SupplierMatchStats } from "./match";
import { resolveVeraParaSupplierItems } from "./vera-resolve";
import type { SupplierRow } from "./parse";
import { getSupplierAdapter } from "./registry";
import { SupplierAuthError } from "./santeaccess";

export interface SupplierSyncResult {
  supplier: string;
  status: "ok" | "error" | "blocked" | "skipped";
  rows: number;
  created: number;
  changed: number;
  missing: number;
  match?: SupplierMatchStats;
  message?: string;
  durationMs: number;
}

const CHUNK = 400;
/** A sync that loses more than this share of the catalogue marks nothing as missing. */
const MISSING_GUARD = 0.4;

/**
 * Full synchronisation of one supplier: download the catalogue, upsert the
 * items, append price history on every change, mark vanished items missing,
 * then match new/unmatched items. Runs in the worker or CLI, never in a request.
 */
export async function syncSupplier(db: Database, supplier: Supplier, opts: { log?: (msg: string) => void; skipMatching?: boolean } = {}): Promise<SupplierSyncResult> {
  const log = opts.log ?? (() => {});
  const started = Date.now();
  const adapter = getSupplierAdapter(supplier.adapterKey);
  const base: SupplierSyncResult = { supplier: supplier.slug, status: "ok", rows: 0, created: 0, changed: 0, missing: 0, durationMs: 0 };

  const finish = async (r: SupplierSyncResult, status: "ok" | "error" | "blocked", message: string) => {
    r.durationMs = Date.now() - started;
    await db
      .update(suppliers)
      .set({
        lastSyncStatus: status,
        lastSyncMessage: message.slice(0, 1000),
        lastSyncDurationMs: r.durationMs,
        syncStartedAt: null,
        ...(status === "ok" ? { lastSyncAt: sql`now()` } : {}),
        updatedAt: sql`now()`,
      })
      .where(eq(suppliers.id, supplier.id));
    return r;
  };

  if (!adapter.configured()) {
    return finish({ ...base, status: "skipped", message: adapter.configHint }, "error", adapter.configHint);
  }

  let rows: SupplierRow[];
  try {
    rows = await adapter.fetchCatalogue(log);
  } catch (err) {
    const msg = (err as Error).message;
    log(`Échec : ${msg}`);
    const blocked = err instanceof SupplierAuthError;
    return finish({ ...base, status: blocked ? "blocked" : "error", message: msg }, blocked ? "blocked" : "error", msg);
  }

  const result: SupplierSyncResult = { ...base, rows: rows.length };
  const existing = new Map(
    (
      await db
        .select({
          id: supplierItems.id,
          externalId: supplierItems.externalId,
          title: supplierItems.title,
          ht: supplierItems.priceHtMillimes,
          ttc: supplierItems.priceTtcMillimes,
          buy: supplierItems.promoBuyQty,
          free: supplierItems.promoFreeQty,
          availability: supplierItems.availability,
          status: supplierItems.status,
          matchStatus: supplierItems.matchStatus,
        })
        .from(supplierItems)
        .where(eq(supplierItems.supplierId, supplier.id))
    ).map((r) => [r.externalId, r]),
  );

  const historyFor: { externalId: string; row: SupplierRow }[] = [];
  const retitled: string[] = [];
  for (const row of rows) {
    const prev = existing.get(row.externalId);
    if (!prev) {
      result.created++;
      historyFor.push({ externalId: row.externalId, row });
    } else {
      if (prev.ht !== row.priceHtMillimes || prev.ttc !== row.priceTtcMillimes || prev.buy !== row.promoBuyQty || prev.free !== row.promoFreeQty || prev.availability !== row.availability) {
        result.changed++;
        historyFor.push({ externalId: row.externalId, row });
      }
      if (prev.title !== row.title && prev.matchStatus !== "manual" && prev.matchStatus !== "rejected") retitled.push(row.externalId);
    }
  }

  for (let i = 0; i < rows.length; i += CHUNK) {
    const chunk = rows.slice(i, i + CHUNK);
    await db
      .insert(supplierItems)
      .values(
        chunk.map((r) => ({
          supplierId: supplier.id,
          externalId: r.externalId,
          code: r.code,
          title: r.title,
          normalizedTitle: normalizeText(r.title),
          gtin: r.gtin,
          imageUrl: r.imageUrl,
          priceHtMillimes: r.priceHtMillimes,
          vatPercent: r.vatPercent,
          priceTtcMillimes: r.priceTtcMillimes,
          promoBuyQty: r.promoBuyQty,
          promoFreeQty: r.promoFreeQty,
          effectiveCostMillimes: r.effectiveCostMillimes,
          availability: r.availability,
          stockLimited: r.stockLimited,
          lastChangedAt: sql`now()`,
        })),
      )
      .onConflictDoUpdate({
        target: [supplierItems.supplierId, supplierItems.externalId],
        set: {
          code: sql`excluded.code`,
          title: sql`excluded.title`,
          normalizedTitle: sql`excluded.normalized_title`,
          gtin: sql`excluded.gtin`,
          imageUrl: sql`excluded.image_url`,
          priceHtMillimes: sql`excluded.price_ht_millimes`,
          vatPercent: sql`excluded.vat_percent`,
          priceTtcMillimes: sql`excluded.price_ttc_millimes`,
          promoBuyQty: sql`excluded.promo_buy_qty`,
          promoFreeQty: sql`excluded.promo_free_qty`,
          effectiveCostMillimes: sql`excluded.effective_cost_millimes`,
          availability: sql`excluded.availability`,
          stockLimited: sql`excluded.stock_limited`,
          status: sql`'active'`,
          lastSeenAt: sql`now()`,
          lastChangedAt: sql`case when ${supplierItems.priceTtcMillimes} is distinct from excluded.price_ttc_millimes
            or ${supplierItems.promoBuyQty} is distinct from excluded.promo_buy_qty
            or ${supplierItems.promoFreeQty} is distinct from excluded.promo_free_qty
            or ${supplierItems.availability} is distinct from excluded.availability
            then now() else ${supplierItems.lastChangedAt} end`,
          updatedAt: sql`now()`,
        },
      });
  }

  // A renamed article may be a different product: match it again.
  for (let i = 0; i < retitled.length; i += CHUNK) {
    await db
      .update(supplierItems)
      .set({ matchStatus: "unmatched", productId: null, candidateProductId: null })
      .where(and(eq(supplierItems.supplierId, supplier.id), inArray(supplierItems.externalId, retitled.slice(i, i + CHUNK))));
  }

  // Price history for new and changed items.
  if (historyFor.length) {
    const ids = new Map<string, number>();
    const exts = historyFor.map((h) => h.externalId);
    for (let i = 0; i < exts.length; i += CHUNK) {
      const got = await db
        .select({ id: supplierItems.id, externalId: supplierItems.externalId })
        .from(supplierItems)
        .where(and(eq(supplierItems.supplierId, supplier.id), inArray(supplierItems.externalId, exts.slice(i, i + CHUNK))));
      for (const g of got) ids.set(g.externalId, g.id);
    }
    const values = historyFor
      .map((h) => ({
        itemId: ids.get(h.externalId)!,
        priceHtMillimes: h.row.priceHtMillimes,
        priceTtcMillimes: h.row.priceTtcMillimes,
        promoBuyQty: h.row.promoBuyQty,
        promoFreeQty: h.row.promoFreeQty,
        isAvailable: h.row.availability === "in_stock",
      }))
      .filter((v) => v.itemId);
    for (let i = 0; i < values.length; i += CHUNK) await db.insert(supplierPriceHistory).values(values.slice(i, i + CHUNK));
  }

  // Items no longer listed.
  const seen = new Set(rows.map((r) => r.externalId));
  const vanished = [...existing.values()].filter((e) => e.status === "active" && !seen.has(e.externalId)).map((e) => e.id);
  const activeBefore = [...existing.values()].filter((e) => e.status === "active").length;
  if (vanished.length && (activeBefore === 0 || vanished.length / activeBefore <= MISSING_GUARD)) {
    for (let i = 0; i < vanished.length; i += CHUNK) {
      await db.update(supplierItems).set({ status: "missing", updatedAt: sql`now()` }).where(inArray(supplierItems.id, vanished.slice(i, i + CHUNK)));
    }
    result.missing = vanished.length;
  } else if (vanished.length) {
    log(`${vanished.length} article(s) absents : au-delà du seuil de sécurité, aucun n’est marqué disparu`);
  }

  await db
    .update(suppliers)
    .set({ itemCount: sql`(select count(*)::int from supplier_items where supplier_id = ${supplier.id} and status = 'active')` })
    .where(eq(suppliers.id, supplier.id));

  if (!opts.skipMatching) {
    log("Rapprochement des articles avec les produits…");
    result.match = await matchSupplierItems(db, { supplierId: supplier.id, log });
    // Then from VeraPara's side: its products without a purchase price.
    try {
      const v = await resolveVeraParaSupplierItems(db, { log });
      log(`Produits VeraPara : ${v.linked.length} article(s) lié(s), ${v.proposed.length} proposé(s)`);
    } catch (err) {
      log(`Liaison des produits VeraPara impossible : ${(err as Error).message}`);
    }
  }

  const m = result.match;
  const msg = `${result.rows} articles · ${result.created} nouveaux · ${result.changed} modifiés · ${result.missing} disparus${m ? ` · rapprochés ${m.auto}, à vérifier ${m.review}, sans équivalent ${m.unmatched} (sur ${m.processed} traités)` : ""}`;
  log(msg);
  return finish({ ...result, message: msg }, "ok", msg);
}

/**
 * Claim and run every supplier that is due (scheduled) or requested from the
 * admin. The claim is atomic, so several workers never sync the same supplier.
 */
export async function runDueSupplierSyncs(db: Database, workerLog: (msg: string) => void = console.log): Promise<SupplierSyncResult[]> {
  const [sched] = await db.select().from(settings).where(eq(settings.key, "scheduler.enabled"));
  const schedulerOn = sched ? sched.value !== false : true;
  const claimed = await db.execute<{ id: number }>(sql`
    update suppliers set sync_started_at = now(), sync_requested_at = null, updated_at = now()
    where is_active
      and (sync_started_at is null or sync_started_at < now() - interval '30 minutes')
      and (sync_requested_at is not null
           or (${schedulerOn} and sync_frequency_minutes > 0
               and (last_sync_at is null or last_sync_at < now() - make_interval(mins => sync_frequency_minutes))
               and (updated_at < now() - interval '15 minutes' or last_sync_status = 'unknown')))
    returning id`);
  const results: SupplierSyncResult[] = [];
  for (const { id } of claimed.rows) {
    const [s] = await db.select().from(suppliers).where(eq(suppliers.id, id));
    if (!s) continue;
    workerLog(`→ Fournisseur ${s.name} : synchronisation`);
    const r = await syncSupplier(db, s, { log: (m) => workerLog(`  [${s.slug}] ${m}`) });
    workerLog(`← Fournisseur ${s.name} : ${r.status}`);
    results.push(r);
  }
  return results;
}
