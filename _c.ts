import "./scripts/_env";
import { sql } from "drizzle-orm";
import { getDb, closeDb } from "./lib/db/client";
(async () => { console.log((await getDb().execute(sql`select count(*)::int n, count(hash)::int ok, count(error)::int err, (select error from image_fingerprints where error is not null limit 1) sample from image_fingerprints`)).rows); })().finally(closeDb);
