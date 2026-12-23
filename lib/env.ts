import { z } from "zod";

/**
 * Server-side environment. Never import this module from a Client Component:
 * none of these values may reach the browser.
 */
const schema = z.object({
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required").optional(),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(50).default(10),
  /** Disable TLS only for a local development database. */
  DATABASE_SSL: z.enum(["require", "disable"]).default("require"),
  AUTH_SECRET: z.string().min(32, "AUTH_SECRET must be at least 32 characters").optional(),
  CRON_SECRET: z.string().min(24, "CRON_SECRET must be at least 24 characters").optional(),
  SITE_URL: z.url().default("http://localhost:3000"),
  SCRAPER_USER_AGENT: z.string().default("VParaCompareBot/1.0 (+price comparison; respects robots.txt)"),
  SCRAPER_CONTACT_URL: z.string().optional(),
  SCRAPER_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).default(25000),
  SCRAPER_MAX_RETRIES: z.coerce.number().int().min(0).max(8).default(3),
  SCRAPER_ENABLE_BROWSER: z.enum(["true", "false"]).default("false"),
  /** Chromium/Chrome executable used by playwright-core when browser rendering is enabled. */
  SCRAPER_BROWSER_PATH: z.string().optional(),
  VERAPARA_API_URL: z.string().optional(),
  VERAPARA_API_KEY: z.string().optional(),
  /**
   * The VeraPara shop's own PostgreSQL database (a separate database from
   * DATABASE_URL). Read for the VeraPara catalogue; written only when an admin
   * applies a price from /admin/tarifs.
   */
  VERAPARA_DATABASE_URL: z.string().optional(),
  /** VeraPara's own customer account on the Santé Access B2B portal (wholesale prices). */
  SANTEACCESS_LOGIN: z.string().optional(),
  SANTEACCESS_PASSWORD: z.string().optional(),
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
});

export type Env = z.infer<typeof schema>;

let cached: Env | null = null;

export function env(): Env {
  if (cached) return cached;
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid environment configuration: ${issues}`);
  }
  cached = parsed.data;
  return cached;
}

export function requireEnv<K extends keyof Env>(key: K): NonNullable<Env[K]> {
  const v = env()[key];
  if (v === undefined || v === null || v === "") {
    throw new Error(`Missing required environment variable ${String(key)}`);
  }
  return v as NonNullable<Env[K]>;
}
