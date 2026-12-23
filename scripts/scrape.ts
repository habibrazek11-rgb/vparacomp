/**
 * Run synchronisation jobs directly from the command line (no worker needed).
 *
 *   npm run scrape:all                                   # full sync of every active merchant
 *   npm run scrape:merchant -- --merchant=paraland       # one merchant (slug)
 *   npm run scrape:merchant -- --merchant=paraland --limit=25
 *   npm run scrape:prices                                # prices only, all merchants
 *   npm run scrape:prices -- --merchant=pharma-shop
 *   npm run scrape:merchant -- --merchant=parashop --retry-failed
 *   npm run scrape:merchant -- --merchant=paraland --url=https://paraland.tn/1906-....html[,url2]
 *   npm run scrape:all -- --filter="la-roche-posay|bioderma" --limit=100   # targeted sync
 *
 * Jobs are persisted in PostgreSQL, so an interrupted run resumes with
 * `npm run worker -- --once` (or by running the same command again).
 */
import { closeBrowser } from "../lib/scraper/browser";
import "./_env";
import os from "node:os";
import { eq } from "drizzle-orm";
import { closeDb, getDb } from "../lib/db/client";
import { merchants } from "../lib/db/schema";
import { claimNextJob, enqueueJob, type JobType } from "../lib/jobs/queue";
import { runJob } from "../lib/scraper/runner";
import { parseArgs } from "./_env";

async function main() {
  const { args, positional } = parseArgs();
  const mode = (positional[0] ?? "merchant") as "all" | "merchant" | "prices";
  const db = getDb();
  const workerId = `cli:${os.hostname()}:${process.pid}`;

  let type: JobType = mode === "prices" ? "prices" : "full";
  if (args["retry-failed"]) type = "retry_failed";
  const options = {
    limit: args.limit ? Number(args.limit) : undefined,
    urls: typeof args.url === "string" ? args.url.split(",").map((u) => u.trim()).filter(Boolean) : undefined,
    urlPattern: typeof args.filter === "string" ? args.filter : undefined,
    skipMatching: Boolean(args["skip-matching"]),
  };

  let targets = await db.select().from(merchants).where(eq(merchants.isActive, true));
  if (mode === "merchant" || typeof args.merchant === "string") {
    const slug = String(args.merchant ?? "");
    if (!slug) {
      console.error("Précisez --merchant=<slug>. Marchands : " + targets.map((m) => m.slug).join(", "));
      process.exit(1);
    }
    targets = targets.filter((m) => m.slug === slug);
    if (!targets.length) {
      console.error(`Marchand « ${slug} » introuvable ou inactif.`);
      process.exit(1);
    }
  }

  const summary: { merchant: string; job: number; status: string }[] = [];
  for (const m of targets) {
    const { job, created } = await enqueueJob(db, { merchantId: m.id, type, triggeredBy: "cli", options });
    if (!created) console.log(`• Job #${job.id} déjà en file/en cours pour ${m.name} : reprise.`);
    const claimed = await claimNextJob(db, workerId, { jobId: job.id });
    if (!claimed) {
      console.log(`• Job #${job.id} est exécuté par un autre worker, ignoré.`);
      summary.push({ merchant: m.name, job: job.id, status: "busy" });
      continue;
    }
    const status = await runJob(db, claimed, { workerId, verbose: Boolean(args.verbose) });
    summary.push({ merchant: m.name, job: job.id, status });
  }
  console.log("\nRésumé :");
  console.table(summary);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => Promise.all([closeDb(), closeBrowser()]));
