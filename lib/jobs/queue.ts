import { and, eq, inArray, sql } from "drizzle-orm";
import type { Database } from "../db/client";
import { merchants, scrapingJobs, settings, type JobOptions, type ScrapingJob } from "../db/schema";

export type JobType = "full" | "prices" | "retry_failed" | "match";

/** A running job whose heartbeat is older than this is considered abandoned and resumed. */
export const STALE_HEARTBEAT_SECONDS = 180;

/** Queue a job unless an equivalent one is already queued or running. */
export async function enqueueJob(
  db: Database,
  input: { merchantId: number | null; type: JobType; triggeredBy: string; options?: JobOptions },
): Promise<{ job: ScrapingJob; created: boolean }> {
  const existing = await db
    .select()
    .from(scrapingJobs)
    .where(
      and(
        input.merchantId === null ? sql`${scrapingJobs.merchantId} is null` : eq(scrapingJobs.merchantId, input.merchantId),
        eq(scrapingJobs.type, input.type),
        inArray(scrapingJobs.status, ["queued", "running", "paused"]),
      ),
    )
    .limit(1);
  if (existing[0]) return { job: existing[0], created: false };
  const [job] = await db
    .insert(scrapingJobs)
    .values({ merchantId: input.merchantId, type: input.type, triggeredBy: input.triggeredBy, options: input.options ?? {} })
    .returning();
  return { job, created: true };
}

export async function enqueueAllMerchants(db: Database, type: Exclude<JobType, "match">, triggeredBy: string, options?: JobOptions) {
  const list = await db.select({ id: merchants.id }).from(merchants).where(eq(merchants.isActive, true));
  const out = [];
  for (const m of list) out.push(await enqueueJob(db, { merchantId: m.id, type, triggeredBy, options }));
  return out;
}

/** Atomically claim the next runnable job (queued, or running with a stale heartbeat). */
export async function claimNextJob(db: Database, workerId: string, filter?: { jobId?: number }): Promise<ScrapingJob | null> {
  const res = await db.execute<{ id: number }>(sql`
    update scraping_jobs set status = 'running', worker_id = ${workerId}, heartbeat_at = now(),
      started_at = coalesce(started_at, now()), updated_at = now()
    where id = (
      select id from scraping_jobs
      where (status = 'queued' or (status = 'running' and heartbeat_at < now() - make_interval(secs => ${STALE_HEARTBEAT_SECONDS})))
        ${filter?.jobId ? sql`and id = ${filter.jobId}` : sql``}
        -- one running job per merchant
        and not exists (
          select 1 from scraping_jobs r where r.status = 'running' and r.id <> scraping_jobs.id
            and r.merchant_id is not distinct from scraping_jobs.merchant_id
            and r.heartbeat_at >= now() - make_interval(secs => ${STALE_HEARTBEAT_SECONDS})
        )
      order by created_at
      for update skip locked
      limit 1
    )
    returning id`);
  const id = res.rows[0]?.id;
  if (!id) return null;
  const [job] = await db.select().from(scrapingJobs).where(eq(scrapingJobs.id, id));
  return job ?? null;
}

export async function setJobStatus(db: Database, jobId: number, status: "paused" | "cancelled" | "queued") {
  const allowed: Record<string, string[]> = {
    paused: ["queued", "running"],
    cancelled: ["queued", "running", "paused"],
    queued: ["paused", "failed", "cancelled"],
  };
  const [job] = await db
    .update(scrapingJobs)
    .set({
      status,
      updatedAt: sql`now()`,
      ...(status === "cancelled" ? { finishedAt: sql`now()` } : {}),
      ...(status === "queued" ? { error: null, finishedAt: null } : {}),
    })
    .where(and(eq(scrapingJobs.id, jobId), inArray(scrapingJobs.status, allowed[status] as ScrapingJob["status"][])))
    .returning();
  return job ?? null;
}

/** Enqueue jobs for merchants whose configured frequency has elapsed. */
export async function enqueueDueJobs(db: Database, triggeredBy = "scheduler") {
  const [flag] = await db.select().from(settings).where(eq(settings.key, "scheduler.enabled"));
  if (flag && flag.value === false) return { enabled: false, created: [] as number[] };
  const due = await db.execute<{ id: number; kind: "full" | "prices" }>(sql`
    select m.id,
      case when m.last_sync_at is null or m.last_sync_at < now() - make_interval(mins => m.sync_frequency_minutes) then 'full'
           else 'prices' end as kind
    from merchants m
    where m.is_active and m.sync_frequency_minutes > 0
      and (
        m.last_sync_at is null
        or m.last_sync_at < now() - make_interval(mins => m.sync_frequency_minutes)
        or (m.price_sync_frequency_minutes > 0 and coalesce(m.last_price_sync_at, m.last_sync_at) < now() - make_interval(mins => m.price_sync_frequency_minutes))
      )
      and not exists (select 1 from scraping_jobs j where j.merchant_id = m.id and j.status in ('queued', 'running', 'paused'))`);
  const created: number[] = [];
  for (const row of due.rows) {
    const { job, created: isNew } = await enqueueJob(db, { merchantId: row.id, type: row.kind, triggeredBy });
    if (isNew) created.push(job.id);
  }
  return { enabled: true, created };
}
