import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { AutoRefresh } from "@/components/admin/auto-refresh";
import { AdminPageHeader, Empty, LinkPager, Panel, StatusBadge, TableSkeleton } from "@/components/admin/ui";
import { DatabaseUnavailable } from "@/components/common/states";
import { requireRole } from "@/lib/auth/session";
import { formatDateTime, formatDuration, formatNumber } from "@/lib/format";
import { getFailedItems, getJob, getJobItemSummary, getJobLogs } from "@/lib/queries/admin";
import { load } from "@/lib/queries/safe";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Journal de synchronisation" };

const LEVELS = [
  { key: "", label: "Tout" },
  { key: "info", label: "Info+" },
  { key: "warn", label: "Avertissements" },
  { key: "error", label: "Erreurs" },
];

export default function JobPage({ params, searchParams }: PageProps<"/admin/scraping/jobs/[id]">) {
  return (
    <>
      <Link href="/admin/scraping" className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden /> Synchronisation
      </Link>
      <Suspense fallback={<Panel><TableSkeleton rows={14} /></Panel>}>
        <Job params={params} searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function Job({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireRole("analyst");
  const { id: raw } = await params;
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) notFound();
  const sp = await searchParams;
  const level = typeof sp.level === "string" && ["info", "warn", "error"].includes(sp.level) ? sp.level : undefined;
  const page = Math.min(1000, Math.max(1, Number(sp.page) || 1));
  const r = await load(() => Promise.all([getJob(id), getJobLogs(id, { level, page }), getJobItemSummary(id), getFailedItems(id)]));
  if (!r.ok) return <DatabaseUnavailable error={r.error === "unavailable" ? r.message : undefined} />;
  const [job, logs, items, failed] = r.data;
  if (!job) notFound();
  const options = Object.entries(job.options ?? {}).filter(([, v]) => v !== undefined && v !== null && v !== false);

  return (
    <>
      <AdminPageHeader
        title={`Tâche #${job.id} — ${job.merchant_name ?? "tous les marchands"}`}
        description={
          <span className="inline-flex flex-wrap items-center gap-2">
            <StatusBadge status={job.status} /> {job.type} · phase {job.phase} · lancée par {job.triggered_by} · {formatDateTime(job.created_at)}
          </span>
        }
        actions={<AutoRefresh active={job.status === "running" || job.status === "queued"} />}
      />
      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-8">
        {[
          ["Découverts", job.discovered_count],
          ["Traités", job.processed_count],
          ["Réussis", job.succeeded_count],
          ["Échecs", job.failed_count],
          ["Ignorés", job.skipped_count],
          ["Nouvelles offres", job.new_offers_count],
          ["Prix modifiés", job.price_changes_count],
          ["Disparus", job.missing_count],
        ].map(([label, value]) => (
          <div key={label as string} className="rounded-xl border bg-card p-3">
            <p className="text-[11px] text-muted-foreground">{label}</p>
            <p className="text-lg font-bold tabular">{formatNumber(value as number)}</p>
          </div>
        ))}
      </div>
      <p className="mb-4 text-xs text-muted-foreground">
        Durée : {formatDuration(job.duration_ms)} · file : {Object.entries(items).map(([k, v]) => `${k} ${v}`).join(", ") || "vide"}
        {options.length ? ` · options : ${options.map(([k, v]) => `${k}=${Array.isArray(v) ? `${v.length} URL` : String(v)}`).join(", ")}` : ""}
      </p>
      {job.error ? <p className="mb-4 rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">{job.error}</p> : null}

      {failed.length ? (
        <Panel title="Pages en échec" className="mb-6">
          <ul className="divide-y text-xs">
            {failed.map((f) => (
              <li key={f.url} className="px-4 py-2">
                <span className="break-all font-mono">{f.url}</span>
                <span className="block text-destructive">
                  {f.error} ({f.attempts} tentative{f.attempts > 1 ? "s" : ""})
                </span>
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}

      <Panel
        title={`Journal (${formatNumber(logs.total)})`}
        actions={
          <nav className="flex gap-1" aria-label="Niveau">
            {LEVELS.map((l) => (
              <Link
                key={l.key}
                href={`/admin/scraping/jobs/${job.id}${l.key ? `?level=${l.key}` : ""}`}
                className={cn("rounded-md px-2 py-1 text-xs", (level ?? "") === l.key ? "bg-primary text-primary-foreground" : "hover:bg-secondary")}
              >
                {l.label}
              </Link>
            ))}
          </nav>
        }
      >
        {logs.items.length ? (
          <ol className="divide-y font-mono text-xs">
            {logs.items.map((l) => (
              <li key={l.id} className="flex gap-3 px-4 py-1.5">
                <span className="shrink-0 text-muted-foreground tabular">{formatDateTime(l.created_at)}</span>
                <span
                  className={cn(
                    "w-12 shrink-0 font-semibold uppercase",
                    l.level === "error" ? "text-destructive" : l.level === "warn" ? "text-warning-foreground" : "text-muted-foreground",
                  )}
                >
                  {l.level}
                </span>
                <span className="min-w-0 break-words">
                  {l.message}
                  {l.url ? <span className="block break-all text-muted-foreground">{l.url}</span> : null}
                </span>
              </li>
            ))}
          </ol>
        ) : (
          <Empty>Aucune entrée de journal.</Empty>
        )}
        <LinkPager page={page} pageCount={logs.pageCount} basePath={`/admin/scraping/jobs/${job.id}`} sp={sp} />
      </Panel>
    </>
  );
}
