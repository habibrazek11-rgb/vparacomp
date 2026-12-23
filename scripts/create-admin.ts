/**
 * Create or update an administrator account.
 *   npm run admin:create -- --email=admin@example.tn --password='…' [--role=admin|analyst] [--name="…"]
 */
import "./_env";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { hashPassword } from "../lib/auth/password";
import { closeDb, getDb } from "../lib/db/client";
import { users } from "../lib/db/schema";
import { parseArgs } from "./_env";

const input = z.object({
  email: z.email(),
  password: z.string().min(12, "12 caractères minimum"),
  role: z.enum(["admin", "analyst"]).default("admin"),
  name: z.string().max(120).optional(),
});

async function main() {
  const { args } = parseArgs();
  const parsed = input.safeParse(args);
  if (!parsed.success) {
    console.error("Arguments invalides :", parsed.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; "));
    process.exit(1);
  }
  const { email, password, role, name } = parsed.data;
  const db = getDb();
  const passwordHash = await hashPassword(password);
  const existing = await db.execute<{ id: number }>(sql`select id from users where lower(email) = lower(${email})`);
  if (existing.rows[0]) {
    await db.execute(sql`update users set password_hash = ${passwordHash}, role = ${role}::user_role, session_version = session_version + 1,
      is_active = true, updated_at = now() where id = ${existing.rows[0].id}`);
    console.log(`✓ Compte ${email} mis à jour (rôle ${role}); sessions existantes révoquées.`);
  } else {
    await db.insert(users).values({ email: email.toLowerCase(), passwordHash, role, name: name ?? null });
    console.log(`✓ Compte ${email} créé (rôle ${role}).`);
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
