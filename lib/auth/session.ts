import "server-only";
import { eq } from "drizzle-orm";
import { io } from "next/cache";
import { cookies } from "next/headers";
import { forbidden, redirect } from "next/navigation";
import { getDb, isDatabaseConfigured } from "../db/client";
import { users } from "../db/schema";
import { SESSION_COOKIE, SESSION_MAX_AGE, signSession, verifySessionToken, type Role } from "./token";

export interface CurrentUser {
  id: number;
  email: string;
  name: string | null;
  role: Role;
}

/** Read and validate the session (signature, expiry, revocation, account state). */
export async function getCurrentUser(): Promise<CurrentUser | null> {
  // Read the cookie first: this makes every caller request-time (never
  // prerendered), even when the server is not configured yet.
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!isDatabaseConfigured() || !process.env.AUTH_SECRET) return null;
  // Checking the token's expiry reads the clock: keep it out of prerendering
  // (cookies can be available there, e.g. when validating instant navigations).
  await io();
  const claims = await verifySessionToken(token);
  if (!claims) return null;
  const [u] = await getDb()
    .select({ id: users.id, email: users.email, name: users.name, role: users.role, ver: users.sessionVersion, active: users.isActive })
    .from(users)
    .where(eq(users.id, claims.uid));
  if (!u || !u.active || u.ver !== claims.ver) return null;
  return { id: u.id, email: u.email, name: u.name, role: u.role };
}

export async function startSession(user: { id: number; role: Role; sessionVersion: number }) {
  const token = await signSession({ uid: user.id, role: user.role, ver: user.sessionVersion });
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_MAX_AGE,
  });
}

export async function endSession() {
  (await cookies()).delete(SESSION_COOKIE);
}

export async function requireUser(next = "/"): Promise<CurrentUser> {
  const u = await getCurrentUser();
  if (!u) redirect(`/connexion?next=${encodeURIComponent(next)}`);
  return u;
}

const RANK: Record<Role, number> = { user: 0, analyst: 1, admin: 2 };

/** Role-based authorisation for admin pages, actions and route handlers. */
export async function requireRole(min: Exclude<Role, "user">, next = "/admin"): Promise<CurrentUser> {
  const u = await requireUser(next);
  if (RANK[u.role] < RANK[min]) forbidden();
  return u;
}

export function hasRole(u: CurrentUser | null, min: Role) {
  return Boolean(u && RANK[u.role] >= RANK[min]);
}
