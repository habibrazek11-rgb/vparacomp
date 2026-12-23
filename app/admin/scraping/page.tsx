import { CircleAlert, Pause, Play, RefreshCw, RotateCcw, Square, Tags } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ActionButton } from "@/components/admin/action-button";
import { AutoRefresh } from "@/components/admin/auto-refresh";
import { MerchantSettingsForm } from "@/components/admin/merchant-settings-form";
import { AdminPageHeader, Empty, Panel, StatusBadge, TableSkeleton } from "@/components/admin/ui";
import { DatabaseUnavailable } from "@/components/common/states";
import { Progress } from "@/components/ui/progress";
import { enqueueMatchingAction, setJobStatusAction, startMerchantSyncAction, syncAllAction } from "@/lib/actions/admin";
import { hasRole, requireRole } from "@/lib/auth/session";
import { STALE_HEARTBEAT_SECONDS } from "@/lib/jobs/queue";
import { MERCHANTS } from "@/lib/merchants/registry";
import { formatDateTime, formatDuration, formatNumber, relativeTime } from "@/lib/format";
import { getMerchantsAdmin, getRecentJobs, type MerchantAdminRow } from "@/lib/queries/admin";
import { requestTime } from "@/lib/request-time";
import { load } from "@/lib/queries/safe";
import { ADAPTERS } from "@/lib/scraper/adapters";

export const metadata: Metadata = { title: "Synchronisation" };

const JOB_TYPE: Record<string, string> = { full: "Complète", prices: "Prix", retry_failed: "Reprise des échecs", match: "Rapprochement" };

export default function ScrapingPage() {
  return (
    <>
      <AdminPageHeader
        title="Synchronisation des marchands"
        description={
          <>
            Les tâches sont enregistrées dans PostgreSQL et exécutées par le worker (<code className="rounded bg-secondary px-1 text-xs">npm run worker</code>), jamais
            dans une requête HTTP. Les règles robots.txt sont respectées ; un site qui bloque l’accès (CAPTCHA, anti-robot) est signalé et n’est pas contourné.
          </>
        }
        actions={
          <>
            <ActionButton action={syncAllAction.bind(null, "prices")}>
              <Tags className="size-4" aria-hidden /> Prix de tous les marchands
            </ActionButton>
            <ActionButton action={syncAllAction.bind(null, "full")} variant="default" confirm="Lancer une synchronisation complète de tous les marchands ?">
              <RefreshCw className="size-4" aria-hidden /> Tout synchroniser
            </ActionButton>
            <ActionButton action={enqueueMatchingAction}>Rapprochement</ActionButton>
          </>
        }
      />
      <Suspense fallback={<Panel><TableSkeleton rows={10} /></Panel>}>
        <Content />
      </Suspense>
    </>
  );
}

async function Content() {
  const user = await requireRole("analyst");
  const r = await load(() => Promise.all([getMerchantsAdmin(), getRecentJobs(25)]));
  if (!r.ok) return <DatabaseUnavailable error={r.error === "unavailable" ? r.message : undefined} />;
  const [merchants, jobs] = r.data;
  const active = jobs.some((j) => j.status === "running" || j.status === "queued");
  const now = requestTime();
  const workerStale = jobs.some((j) => j.status === "running" && j.heartbeat_at && now - new Date(j.heartbeat_at).getTime() > STALE_HEARTBEAT_SECONDS * 1000);
  const queuedOld = jobs.some((j) => j.status === "queued" && now - new Date(j.created_at).getTime() > 10 * 60 * 1000);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <AutoRefresh active={active} />
        {workerStale || queuedOld ? (
          <p className="inline-flex items-center gap-1.5 rounded-lg bg-warning/15 px-3 py-1.5 text-xs font-medium text-warning-foreground">
            <CircleAlert className="size-4" aria-hidden />
            {workerStale ? "Une tâche ne donne plus signe de vie : le worker est peut-être arrêté (elle sera reprise automatiquement)." : "Des tâches attendent depuis plus de 10 minutes : vérifiez que le worker tourne."}
          </p>
        ) : null}
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        {merchants.map((m) => (
          <MerchantCard key={m.id} m={m} canEdit={hasRole(user, "admin")} now={now} />
        ))}
      </div>

      <Panel title="Dernières tâches">
        {jobs.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[56rem] text-sm">
              <thead className="bg-secondary/50 text-xs text-muted-foreground">
                <tr>
                  <th className="px-4 py-2 text-start font-medium">#</th>
                  <th className="px-2 py-2 text-start font-medium">Marchand</th>
                  <th className="px-2 py-2 text-start font-medium">Type</th>
                  <th className="px-2 py-2 text-start font-medium">Statut</th>
                  <th className="px-2 py-2 text-end font-medium">Traités</th>
                  <th className="px-2 py-2 text-end font-medium">Échecs</th>
                  <th className="px-2 py-2 text-end font-medium">Nouveaux / prix modifiés</th>
                  <th className="px-2 py-2 text-start font-medium">Début</th>
                  <th className="px-2 py-2 text-end font-medium">Durée</th>
                  <th className="px-4 py-2 text-end font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {jobs.map((j) => (
                  <tr key={j.id} className="border-t">
                    <td className="px-4 py-2 tabular">
                      <Link href={`/admin/scraping/jobs/${j.id}`} className="text-primary hover:underline">
                        {j.id}
                      </Link>
                    </td>
                    <td className="px-2 py-2">{j.merchant_name ?? "Tous"}</td>
                    <td className="px-2 py-2">{JOB_TYPE[j.type] ?? j.type}</td>
                    <td className="px-2 py-2">
                      <StatusBadge status={j.status} />
                      {j.error ? (
                        <span className="mt-0.5 line-clamp-1 max-w-[16rem] text-[11px] text-destructive" title={j.error}>
                          {j.error}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-2 py-2 text-end tabular">
                      {formatNumber(j.processed_count)} / {formatNumber(j.discovered_count)}
                    </td>
                    <td className="px-2 py-2 text-end tabular">{formatNumber(j.failed_count)}</td>
                    <td className="px-2 py-2 text-end tabular">
                      {formatNumber(j.new_offers_count)} / {formatNumber(j.price_changes_count)}
                    </td>
                    <td className="px-2 py-2 whitespace-nowrap text-muted-foreground">{formatDateTime(j.started_at ?? j.created_at)}</td>
                    <td className="px-2 py-2 text-end tabular">{formatDuration(j.duration_ms ?? (j.started_at && j.status === "running" ? now - new Date(j.started_at).getTime() : null))}</td>
                    <td className="px-4 py-2 text-end">
                      <JobControls id={j.id} status={j.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty>Aucune tâche pour le moment.</Empty>
        )}
      </Panel>
    </div>
  );
}

function JobControls({ id, status }: { id: number; status: string }) {
  return (
    <div className="flex justify-end gap-1">
      {status === "running" || status === "queued" ? (
        <ActionButton action={setJobStatusAction.bind(null, id, "paused")} variant="ghost" size="icon" title="Mettre en pause">
          <Pause className="size-4" aria-hidden />
        </ActionButton>
      ) : null}
      {status === "paused" || status === "failed" || status === "cancelled" ? (
        <ActionButton action={setJobStatusAction.bind(null, id, "queued")} variant="ghost" size="icon" title="Reprendre">
          <Play className="size-4" aria-hidden />
        </ActionButton>
      ) : null}
      {status === "running" || status === "queued" || status === "paused" ? (
        <ActionButton action={setJobStatusAction.bind(null, id, "cancelled")} variant="ghost" size="icon" title="Annuler" confirm="Annuler cette tâche ?">
          <Square className="size-4" aria-hidden />
        </ActionButton>
      ) : null}
    </div>
  );
}

function MerchantCard({ m, canEdit, now }: { m: MerchantAdminRow; canEdit: boolean; now: number }) {
  const config = MERCHANTS.find((c) => c.slug === m.slug);
  const adapter = config ? ADAPTERS[config.adapterKey] : undefined;
  const running = m.job_status === "running";
  const pct = m.job_discovered ? Math.min(100, Math.round(((m.job_processed ?? 0) / m.job_discovered) * 100)) : 0;
  const matchedPct = m.offers_active ? Math.round((m.offers_matched / m.offers_active) * 100) : 0;

  return (
    <Panel>
      <div className="flex flex-wrap items-start justify-between gap-3 border-b p-4">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="font-semibold">{m.name}</h2>
            {m.is_own_store ? <span className="rounded-md bg-primary/10 px-1.5 py-0.5 text-[11px] font-medium text-primary">Notre boutique</span> : null}
            <StatusBadge status={m.is_active ? m.connection_status : "cancelled"} />
          </div>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {m.base_url.replace(/^https?:\/\//, "")} · {m.platform} · {adapter?.source ?? "adaptateur inconnu"}
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <ActionButton action={startMerchantSyncAction.bind(null, m.id, "prices")}>Prix</ActionButton>
          <ActionButton action={startMerchantSyncAction.bind(null, m.id, "full")} variant="default">
            Synchroniser
          </ActionButton>
          <ActionButton action={startMerchantSyncAction.bind(null, m.id, "retry_failed")} variant="ghost" title="Relancer les pages en échec">
            <RotateCcw className="size-4" aria-hidden />
          </ActionButton>
        </div>
      </div>

      <div className="space-y-3 p-4">
        {m.job_id ? (
          <div className="rounded-lg border bg-secondary/40 p-3">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span>
                <Link href={`/admin/scraping/jobs/${m.job_id}`} className="font-medium text-primary hover:underline">
                  Tâche #{m.job_id}
                </Link>{" "}
                · {JOB_TYPE[m.job_type ?? ""] ?? m.job_type} · <StatusBadge status={m.job_status ?? "queued"} />
                {running && m.job_phase ? <span className="text-muted-foreground"> · {m.job_phase === "discovery" ? "découverte du catalogue" : m.job_phase === "extraction" ? "lecture des fiches" : m.job_phase}</span> : null}
              </span>
              <span className="tabular">
                {formatNumber(m.job_processed)} / {formatNumber(m.job_discovered)}
              </span>
            </div>
            <Progress value={pct} className="mt-2 h-1.5" aria-label={`Progression ${pct} %`} />
            {m.job_heartbeat_at ? <p className="mt-1 text-[11px] text-muted-foreground">Dernier signe de vie {relativeTime(m.job_heartbeat_at, now)}</p> : null}
          </div>
        ) : null}

        <dl className="grid grid-cols-3 gap-3 text-sm sm:grid-cols-5">
          <Stat label="Offres actives" value={formatNumber(m.offers_active)} />
          <Stat label="En stock" value={formatNumber(m.offers_available)} />
          <Stat label="Rapprochées" value={`${matchedPct} %`} />
          <Stat label="Disparues" value={formatNumber(m.offers_missing)} />
          <Stat label="En erreur" value={formatNumber(m.offers_error)} />
        </dl>
        <p className="text-xs text-muted-foreground">
          Dernière synchronisation complète : {m.last_sync_at ? `${relativeTime(m.last_sync_at, now)} (${formatDuration(m.last_sync_duration_ms)})` : "jamais"} · prix :{" "}
          {m.last_price_sync_at ? relativeTime(m.last_price_sync_at, now) : "jamais"}
        </p>
        {m.connection_message && (m.connection_status === "blocked" || m.connection_status === "error") ? (
          <p className="rounded-lg bg-destructive/10 px-3 py-2 text-xs text-destructive">{m.connection_message}</p>
        ) : null}
        {m.last_error ? <p className="line-clamp-2 text-xs text-destructive">Dernier échec : {m.last_error}</p> : null}
        {adapter?.unsupportedFields?.length ? (
          <p className="text-xs text-muted-foreground">
            Champs non publiés par ce site : <span className="font-medium text-foreground">{adapter.unsupportedFields.join(", ")}</span>
          </p>
        ) : null}
        {config?.notes ? <p className="text-xs text-muted-foreground">{config.notes}</p> : null}

        <details className="rounded-lg border">
          <summary className="cursor-pointer px-3 py-2 text-sm font-medium">Fréquence, débit et livraison</summary>
          <div className="border-t p-3">
            <MerchantSettingsForm
              canEdit={canEdit}
              initial={{
                merchantId: m.id,
                isActive: m.is_active,
                syncFrequencyMinutes: m.sync_frequency_minutes,
                priceSyncFrequencyMinutes: m.price_sync_frequency_minutes,
                requestDelayMs: m.request_delay_ms,
                maxConcurrency: m.max_concurrency,
                shippingFee: m.shipping_fee_millimes !== null ? (m.shipping_fee_millimes / 1000).toFixed(3).replace(".", ",") : "",
                freeShippingThreshold: m.free_shipping_threshold_millimes !== null ? (m.free_shipping_threshold_millimes / 1000).toFixed(3).replace(".", ",") : "",
                shippingSource: m.shipping_source ?? "",
              }}
            />
            {m.shipping_verified_at ? <p className="mt-2 text-[11px] text-muted-foreground">Livraison vérifiée le {formatDateTime(m.shipping_verified_at)}</p> : null}
          </div>
        </details>
      </div>
    </Panel>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-[11px] text-muted-foreground">{label}</dt>
      <dd className="font-semibold tabular">{value}</dd>
    </div>
  );
}
