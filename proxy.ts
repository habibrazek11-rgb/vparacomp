import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, verifySessionToken } from "@/lib/auth/token";

/**
 * Optimistic gate for the private area: checks the signed session cookie and
 * role before rendering. Every admin page and action re-checks the session
 * against the database (revocation, deactivated accounts) via requireRole().
 */
export async function proxy(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  const claims = process.env.AUTH_SECRET ? await verifySessionToken(req.cookies.get(SESSION_COOKIE)?.value) : null;

  if (pathname.startsWith("/api/admin")) {
    if (!claims) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    if (claims.role === "user") return NextResponse.json({ error: "forbidden" }, { status: 403 });
    return NextResponse.next();
  }

  if (!claims) {
    const url = req.nextUrl.clone();
    url.pathname = "/connexion";
    url.search = `?next=${encodeURIComponent(pathname + search)}`;
    return NextResponse.redirect(url);
  }
  // Signed-in users without a staff role reach requireRole(), which renders forbidden.tsx (403).
  return NextResponse.next();
}

export const config = {
  matcher: ["/admin/:path*", "/api/admin/:path*", "/favoris", "/alertes"],
};
