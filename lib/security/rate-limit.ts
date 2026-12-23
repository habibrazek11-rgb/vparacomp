import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { sql } from "drizzle-orm";
import { headers } from "next/headers";
import { getDb, isDatabaseConfigured } from "../db/client";

/**
 * Fixed-window rate limiter stored in PostgreSQL (shared by every app
 * instance, no Redis needed). Falls back to an in-memory window when the
 * database is unavailable.
 */
const memory = new Map<string, { count: number; start: number }>();

export async function rateLimit(bucket: string, identifier: string, limit: number, windowSeconds: number): Promise<{ ok: boolean; remaining: number }> {
  const key = `${bucket}:${createHash("sha256").update(identifier).digest("hex").slice(0, 32)}`;
  if (isDatabaseConfigured()) {
    try {
      const res = await getDb().execute<{ count: number }>(sql`
        insert into rate_limits (key, count, window_start) values (${key}, 1, now())
        on conflict (key) do update set
          count = case when rate_limits.window_start < now() - make_interval(secs => ${windowSeconds}) then 1 else rate_limits.count + 1 end,
          window_start = case when rate_limits.window_start < now() - make_interval(secs => ${windowSeconds}) then now() else rate_limits.window_start end
        returning count`);
      const count = res.rows[0]?.count ?? 1;
      return { ok: count <= limit, remaining: Math.max(0, limit - count) };
    } catch {
      /* fall through to memory */
    }
  }
  const now = Date.now();
  const e = memory.get(key);
  if (!e || now - e.start > windowSeconds * 1000) {
    memory.set(key, { count: 1, start: now });
    return { ok: true, remaining: limit - 1 };
  }
  e.count++;
  return { ok: e.count <= limit, remaining: Math.max(0, limit - e.count) };
}

/** Best-effort client IP (behind a trusted reverse proxy / Vercel). */
export async function clientIp(): Promise<string> {
  const h = await headers();
  return h.get("x-real-ip") ?? h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
}

export function safeEqual(a: string, b: string): boolean {
  const A = createHash("sha256").update(a).digest();
  const B = createHash("sha256").update(b).digest();
  return timingSafeEqual(A, B) && a.length === b.length;
}

/** Periodic cleanup of expired windows (called by the scheduler endpoint). */
export async function purgeRateLimits() {
  await getDb().execute(sql`delete from rate_limits where window_start < now() - interval '1 day'`);
}
