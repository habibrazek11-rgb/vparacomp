import { jwtVerify, SignJWT } from "jose";

/** Session token helpers. Safe to import from proxy.ts (no Node-only APIs). */

export const SESSION_COOKIE = "vp_session";
export const SESSION_MAX_AGE = 60 * 60 * 24 * 7;

export type Role = "admin" | "analyst" | "user";

export interface SessionClaims {
  uid: number;
  role: Role;
  ver: number;
}

function key() {
  const secret = process.env.AUTH_SECRET;
  if (!secret || secret.length < 32) throw new Error("AUTH_SECRET manquant ou trop court (32 caractères minimum)");
  return new TextEncoder().encode(secret);
}

export async function signSession(claims: SessionClaims): Promise<string> {
  return new SignJWT({ role: claims.role, ver: claims.ver })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(String(claims.uid))
    .setIssuedAt()
    .setIssuer("vparacomp")
    .setAudience("vparacomp")
    .setExpirationTime(`${SESSION_MAX_AGE}s`)
    .sign(key());
}

export async function verifySessionToken(token: string | undefined | null): Promise<SessionClaims | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, key(), { issuer: "vparacomp", audience: "vparacomp", algorithms: ["HS256"] });
    const uid = Number(payload.sub);
    const role = payload.role as Role;
    if (!Number.isInteger(uid) || !["admin", "analyst", "user"].includes(role)) return null;
    return { uid, role, ver: Number(payload.ver) || 0 };
  } catch {
    return null;
  }
}
