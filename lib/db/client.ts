import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { env, requireEnv } from "../env";
import * as schema from "./schema";

export type Database = NodePgDatabase<typeof schema>;

type GlobalWithDb = typeof globalThis & {
  __vparaPool?: Pool;
  __vparaDb?: Database;
};

const g = globalThis as GlobalWithDb;

function createPool(): Pool {
  const url = requireEnv("DATABASE_URL");
  const { DATABASE_POOL_MAX, DATABASE_SSL } = env();
  // Strip sslmode from the URL so the explicit `ssl` option below is authoritative.
  const connectionString = url.replace(/([?&])sslmode=[^&]*(&|$)/, (_, p, s) => (s ? p : "")).replace(/[?&]$/, "");
  const pool = new Pool({
    connectionString,
    max: DATABASE_POOL_MAX,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 15_000,
    ssl: DATABASE_SSL === "disable" ? false : { rejectUnauthorized: true },
    application_name: "vparacomp",
  });
  pool.on("error", (err) => {
    console.error("[db] idle client error", err.message);
  });
  return pool;
}

export function getPool(): Pool {
  if (!g.__vparaPool) g.__vparaPool = createPool();
  return g.__vparaPool;
}

/** Lazily-initialised Drizzle instance (shared pool across hot reloads). */
export function getDb(): Database {
  if (!g.__vparaDb) g.__vparaDb = drizzle(getPool(), { schema });
  return g.__vparaDb;
}

export function isDatabaseConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL);
}

export async function closeDb(): Promise<void> {
  if (g.__vparaPool) {
    await g.__vparaPool.end();
    g.__vparaPool = undefined;
    g.__vparaDb = undefined;
  }
}

export { schema };
