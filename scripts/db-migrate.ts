import "./_env";
import path from "node:path";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { closeDb, getDb, getPool } from "../lib/db/client";
import { seed } from "../lib/db/seed";

const OWN_TABLES = [
  "merchants", "brands", "categories", "products", "product_variants", "merchant_offers",
  "price_history", "product_matches", "scraping_jobs", "scraping_job_items", "scraping_logs",
  "users", "favorites", "price_alerts", "settings", "rate_limits",
  "suppliers", "supplier_items", "supplier_price_history", "own_price_changes", "purchase_terms", "own_duplicate_candidates",
  "product_lines", "product_line_members", "line_terms", "brand_pricing", "image_fingerprints",
];

async function main() {
  if (!process.env.DATABASE_URL) {
    console.error("✗ DATABASE_URL is not set. Add it to .env.local (see .env.example).");
    process.exit(1);
  }
  const pool = getPool();
  const { rows: tables } = await pool.query<{ table_name: string }>(
    "select table_name from information_schema.tables where table_schema = 'public'",
  );
  const existing = tables.map((t) => t.table_name);
  const { rows: mig } = await pool.query<{ exists: boolean }>(
    "select exists (select 1 from information_schema.tables where table_schema = 'drizzle' and table_name = '__drizzle_migrations') as exists",
  );
  const managed = mig[0]?.exists ?? false;

  console.log(`• Database reachable. ${existing.length} existing table(s) in public schema.`);
  const foreign = existing.filter((t) => !OWN_TABLES.includes(t));
  if (foreign.length) {
    console.log(`• Tables not managed by this app (left untouched): ${foreign.join(", ")}`);
  }
  const clashing = existing.filter((t) => OWN_TABLES.includes(t));
  if (clashing.length && !managed) {
    console.error(
      `✗ Tables ${clashing.join(", ")} already exist but were not created by these migrations.\n` +
        "  Nothing was changed. Rename or back up those tables, or confirm they can be replaced, before migrating.",
    );
    process.exit(2);
  }

  const db = getDb();
  await migrate(db, { migrationsFolder: path.resolve(process.cwd(), "drizzle") });
  console.log("✓ Migrations applied.");
  await seed(db);
  console.log("✓ Merchants and default settings seeded.");
}

main()
  .catch((err) => {
    console.error("✗ Migration failed:", err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
