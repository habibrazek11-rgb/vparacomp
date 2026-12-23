import { NextResponse, type NextRequest } from "next/server";
import { suggest } from "@/lib/queries/catalog";
import { isDatabaseConfigured } from "@/lib/db/client";
import { clientIp, rateLimit } from "@/lib/security/rate-limit";

/** Instant-search suggestions (products + brands). */
export async function GET(req: NextRequest) {
  const q = (req.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 80);
  if (q.length < 2 || !isDatabaseConfigured()) return NextResponse.json({ products: [], brands: [] });
  const limited = await rateLimit("search", await clientIp(), 120, 60);
  if (!limited.ok) return NextResponse.json({ error: "rate_limited" }, { status: 429, headers: { "Retry-After": "60" } });
  try {
    const data = await suggest(q);
    return NextResponse.json(data, { headers: { "Cache-Control": "private, max-age=30" } });
  } catch (err) {
    console.error("[search]", (err as Error).message);
    return NextResponse.json({ products: [], brands: [] }, { status: 503 });
  }
}
