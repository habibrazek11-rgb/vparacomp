/**
 * Persistent synchronisation worker.
 *
 *   npm run worker                 # loop forever: schedule due jobs + run queued jobs
 *   npm run worker -- --once       # run queued jobs then exit (cron-style hosts)
 *   npm run worker -- --no-schedule
 *
 * Long-running scraping never runs inside HTTP requests: the admin dashboard
 * and the /api/cron/sync endpoint only enqueue jobs in PostgreSQL.
 */
import { closeBrowser } from "../lib/scraper/browser";
import "./_env";
import os from "node:os";
import { closeDb, getDb } from "../lib/db/client";
import { claimNextJob, enqueueDueJobs } from "../lib/jobs/queue";
import { runJob } from "../lib/scraper/runner";
import { runDueSupplierSyncs } from "../lib/suppliers/sync";
import { parseArgs } from "./_env";

const { args } = parseArgs();
const workerId = `${os.hostname()}:${process.pid}`;
const once = Boolean(args.once);
const schedule = !args["no-schedule"];
const pollMs = Number(args.poll ?? 15_000);
let stopping = false;

process.on("SIGINT", () => {
  console.log("\nArrêt demandé : fin du job en cours puis sortie (Ctrl+C à nouveau pour forcer).");
  if (stopping) process.exit(1);
  stopping = true;
});
process.on("SIGTERM", () => {
  stopping = true;
});

async function main() {
  const db = getDb();
  console.log(`Worker ${workerId} démarré${once ? " (mode --once)" : ""}.`);
  let lastSchedule = 0;
  while (!stopping) {
    if (schedule && Date.now() - lastSchedule > 60_000) {
      lastSchedule = Date.now();
      try {
        const r = await enqueueDueJobs(db, "worker-scheduler");
        if (r.created.length) console.log(`Planificateur : ${r.created.length} job(s) ajouté(s)`);
      } catch (err) {
        console.error("Planificateur :", (err as Error).message);
      }
      // Wholesale suppliers: scheduled syncs and "sync now" requests from the admin.
      try {
        await runDueSupplierSyncs(db);
      } catch (err) {
        console.error("Fournisseurs :", (err as Error).message);
      }
    }
    const job = await claimNextJob(db, workerId);
    if (!job) {
      if (once) break;
      await new Promise((r) => setTimeout(r, pollMs));
      continue;
    }
    console.log(`→ Job #${job.id} (${job.type}) marchand ${job.merchantId ?? "tous"}`);
    const status = await runJob(db, job, { workerId, verbose: Boolean(args.verbose) });
    console.log(`← Job #${job.id} : ${status}`);
  }
}

main()
  .catch((err) => {
    console.error("Worker arrêté :", err);
    process.exitCode = 1;
  })
  .finally(() => Promise.all([closeDb(), closeBrowser()]));
