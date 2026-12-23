import { NextResponse, type NextRequest } from "next/server";
import { getDb, isDatabaseConfigured } from "@/lib/db/client";
import { enqueueDueJobs } from "@/lib/jobs/queue";
import { purgeRateLimits, safeEqual } from "@/lib/security/rate-limit";

/**
 * Scheduler endpoint (Vercel Cron, GitHub Actions, any external cron).
 *
 * It only *enqueues* due jobs in PostgreSQL and returns immediately: the
 * scraping itself is done by the worker (`npm run worker`), never inside an
 * HTTP request. Authenticate with `Authorization: Bearer $CRON_SECRET`.
 */
async function handle(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 24) return NextResponse.json({ error: "CRON_SECRET non configuré" }, { status: 503 });
  const auth = req.headers.get("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!token || !safeEqual(token, secret)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!isDatabaseConfigured()) return NextResponse.json({ error: "DATABASE_URL non configuré" }, { status: 503 });

  const db = getDb();
  const result = await enqueueDueJobs(db, "cron");
  await purgeRateLimits().catch(() => undefined);
  return NextResponse.json({ ok: true, schedulerEnabled: result.enabled, enqueuedJobIds: result.created });
}

export const GET = handle;
export const POST = handle;
