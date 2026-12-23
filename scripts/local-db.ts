/**
 * Local development/test PostgreSQL server backed by PGlite (WASM Postgres).
 * Use it only when no Neon database is available:
 *
 *   npm run db:local            # listens on 127.0.0.1:5433, data in .pglite/
 *   DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5433/postgres DATABASE_SSL=disable
 *
 * Production always uses Neon via DATABASE_URL.
 */
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { parseArgs } from "./_env";

async function main() {
  const { args } = parseArgs();
  const port = Number(args.port ?? 5433);
  const dataDir = args.memory ? undefined : String(args.dir ?? ".pglite");
  const db = await PGlite.create({ dataDir, extensions: { pg_trgm } });
  const server = new PGLiteSocketServer({ db, port, host: "127.0.0.1", maxConnections: 20 } as ConstructorParameters<typeof PGLiteSocketServer>[0]);
  await server.start();
  console.log(`PGlite listening on 127.0.0.1:${port} (${dataDir ?? "in-memory"})`);
  const stop = async () => {
    await server.stop();
    await db.close();
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
