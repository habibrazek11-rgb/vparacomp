/**
 * Current time for request-time server rendering (relative dates, stale
 * badges). Server Components render once per request, so reading the clock
 * here is deterministic for that response; only call it below a
 * `connection()` / Suspense boundary, never in a prerendered shell.
 */
export function requestTime(): number {
  return Date.now();
}
