import "server-only";
import { connection } from "next/server";
import { unstable_rethrow } from "next/navigation";
import { isDatabaseConfigured } from "../db/client";

export type Safe<T> = { ok: true; data: T } | { ok: false; error: "not_configured" | "unavailable"; message?: string };

/** Run a query, turning configuration/connection failures into a renderable state. */
export async function safeQuery<T>(fn: () => Promise<T>): Promise<Safe<T>> {
  if (!isDatabaseConfigured()) return { ok: false, error: "not_configured" };
  try {
    return { ok: true, data: await fn() };
  } catch (err) {
    // Next.js control-flow errors (redirect, notFound, dynamic usage…) must propagate.
    unstable_rethrow(err);
    // Drizzle wraps driver errors as "Failed query: <sql>"; the real reason is in `cause`.
    const e = err as Error & { cause?: unknown };
    const cause = e.cause instanceof Error ? e.cause.message || (e.cause as { code?: string }).code : undefined;
    const message = cause ?? e.message;
    console.error("[db]", cause ? `${cause}\n  in ${e.message.split("\n")[0]}` : e.message);
    return { ok: false, error: "unavailable", message };
  }
}

/**
 * Request-time data loading for Suspense'd sections. `connection()` keeps the
 * section out of the build-time prerender, so a build without database access
 * never bakes an "unavailable" state into the static shell; the query itself
 * is usually a `"use cache"` function (see ./public.ts).
 */
export async function load<T>(fn: () => Promise<T>): Promise<Safe<T>> {
  await connection();
  return safeQuery(fn);
}
