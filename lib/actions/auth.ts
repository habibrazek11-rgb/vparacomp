"use server";

import { sql } from "drizzle-orm";
import { redirect } from "next/navigation";
import { z } from "zod";
import { fakeVerify, hashPassword, verifyPassword } from "@/lib/auth/password";
import { endSession, startSession } from "@/lib/auth/session";
import { getDb, isDatabaseConfigured } from "@/lib/db/client";
import { users } from "@/lib/db/schema";
import { clientIp, rateLimit } from "@/lib/security/rate-limit";

export type AuthState = { error?: string; fieldErrors?: Record<string, string> } | undefined;

/** Only same-site relative paths are accepted as post-login destinations. */
function safeNext(v: FormDataEntryValue | null, fallback = "/"): string {
  const s = typeof v === "string" ? v : "";
  return /^\/(?!\/|\\)[\w\-/?=&%.]*$/.test(s) ? s : fallback;
}

const loginSchema = z.object({
  email: z.email("Adresse e-mail invalide").max(254),
  password: z.string().min(1, "Mot de passe requis").max(200),
});

export async function loginAction(_: AuthState, form: FormData): Promise<AuthState> {
  if (!isDatabaseConfigured() || !process.env.AUTH_SECRET) return { error: "L’authentification n’est pas configurée sur ce serveur." };
  const parsed = loginSchema.safeParse({ email: form.get("email"), password: form.get("password") });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message };
  const ip = await clientIp();
  const [byIp, byEmail] = await Promise.all([
    rateLimit("login-ip", ip, 20, 15 * 60),
    rateLimit("login-email", parsed.data.email.toLowerCase(), 8, 15 * 60),
  ]);
  if (!byIp.ok || !byEmail.ok) return { error: "Trop de tentatives. Réessayez dans quelques minutes." };

  const res = await getDb().execute<{ id: number; password_hash: string; role: "admin" | "analyst" | "user"; session_version: number; is_active: boolean }>(
    sql`select id, password_hash, role, session_version, is_active from users where lower(email) = lower(${parsed.data.email})`,
  );
  const u = res.rows[0];
  const ok = u ? await verifyPassword(parsed.data.password, u.password_hash) : await fakeVerify(parsed.data.password);
  if (!u || !ok || !u.is_active) return { error: "Identifiants incorrects." };
  await getDb().execute(sql`update users set last_login_at = now() where id = ${u.id}`);
  await startSession({ id: u.id, role: u.role, sessionVersion: u.session_version });
  redirect(safeNext(form.get("next"), u.role === "user" ? "/" : "/admin"));
}

const registerSchema = z
  .object({
    name: z.string().trim().max(120).optional(),
    email: z.email("Adresse e-mail invalide").max(254),
    password: z.string().min(10, "10 caractères minimum").max(200),
    confirm: z.string(),
  })
  .refine((d) => d.password === d.confirm, { message: "Les mots de passe ne correspondent pas", path: ["confirm"] });

export async function registerAction(_: AuthState, form: FormData): Promise<AuthState> {
  if (!isDatabaseConfigured() || !process.env.AUTH_SECRET) return { error: "L’inscription n’est pas disponible sur ce serveur." };
  const parsed = registerSchema.safeParse({
    name: form.get("name") || undefined,
    email: form.get("email"),
    password: form.get("password"),
    confirm: form.get("confirm"),
  });
  if (!parsed.success) {
    return { fieldErrors: Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])) };
  }
  const limited = await rateLimit("register-ip", await clientIp(), 5, 60 * 60);
  if (!limited.ok) return { error: "Trop d’inscriptions depuis cette adresse. Réessayez plus tard." };
  const passwordHash = await hashPassword(parsed.data.password);
  // Public sign-ups always get the "user" role; staff accounts are created with `npm run admin:create`.
  const inserted = await getDb()
    .insert(users)
    .values({ email: parsed.data.email.toLowerCase(), name: parsed.data.name ?? null, passwordHash, role: "user" })
    .onConflictDoNothing()
    .returning({ id: users.id, role: users.role, sessionVersion: users.sessionVersion });
  if (!inserted[0]) return { fieldErrors: { email: "Un compte existe déjà avec cette adresse." } };
  await startSession(inserted[0]);
  redirect(safeNext(form.get("next"), "/"));
}

export async function logoutAction() {
  await endSession();
  redirect("/");
}
