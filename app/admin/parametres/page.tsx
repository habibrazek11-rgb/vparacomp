import type { Metadata } from "next";
import { Suspense } from "react";
import { AdminPageHeader, Panel, TableSkeleton } from "@/components/admin/ui";
import { DatabaseUnavailable } from "@/components/common/states";
import { hasRole, requireRole } from "@/lib/auth/session";
import { getSettingsMap } from "@/lib/queries/admin";
import { load } from "@/lib/queries/safe";
import { rulesFromSettings } from "@/lib/pricing";
import { SettingsForm } from "./settings-form";

export const metadata: Metadata = { title: "Paramètres" };

export default function SettingsPage() {
  return (
    <>
      <AdminPageHeader title="Paramètres" description="Réglages enregistrés en base de données (table settings) et partagés par le site et le worker." />
      <Panel className="p-5">
        <Suspense fallback={<TableSkeleton rows={8} />}>
          <Settings />
        </Suspense>
      </Panel>
      <Suspense>
        <Integrations />
      </Suspense>
    </>
  );
}

async function Settings() {
  const user = await requireRole("analyst");
  const r = await load(() => getSettingsMap());
  if (!r.ok) return <DatabaseUnavailable error={r.error === "unavailable" ? r.message : undefined} />;
  const s = r.data;
  const rules = rulesFromSettings(s);
  const n = (k: string, d: number) => (Number.isFinite(Number(s[k])) ? Number(s[k]) : d);
  return (
    <SettingsForm
      canEdit={hasRole(user, "admin")}
      initial={{
        ...rules,
        staleAfterHours: n("offers.stale_after_hours", 72),
        autoThreshold: n("matching.auto_threshold", 0.9),
        reviewThreshold: n("matching.review_threshold", 0.72),
        schedulerEnabled: s["scheduler.enabled"] !== false,
      }}
    />
  );
}

/** Server-side configuration status (never shows secret values). */
async function Integrations() {
  await requireRole("analyst");
  const items = [
    { name: "Base de données (DATABASE_URL)", ok: Boolean(process.env.DATABASE_URL) },
    { name: "Secret de session (AUTH_SECRET)", ok: (process.env.AUTH_SECRET?.length ?? 0) >= 32 },
    { name: "Secret du planificateur (CRON_SECRET)", ok: (process.env.CRON_SECRET?.length ?? 0) >= 24 },
    { name: "API VeraPara autorisée (VERAPARA_API_URL / VERAPARA_API_KEY)", ok: Boolean(process.env.VERAPARA_API_URL && process.env.VERAPARA_API_KEY), hint: "Sans elle, les codes-barres VeraPara ne sont pas disponibles (pages publiques uniquement)." },
    { name: "Envoi d’e-mails pour les alertes", ok: false, hint: "Non implémenté : les alertes atteintes s’affichent dans l’espace utilisateur." },
  ];
  return (
    <Panel className="mt-6" title="Intégrations" description="État de la configuration serveur. Les valeurs secrètes ne sont jamais affichées.">
      <ul className="divide-y text-sm">
        {items.map((i) => (
          <li key={i.name} className="flex items-start justify-between gap-4 px-4 py-2.5">
            <span>
              {i.name}
              {i.hint && !i.ok ? <span className="block text-xs text-muted-foreground">{i.hint}</span> : null}
            </span>
            <span className={i.ok ? "text-xs font-medium text-primary" : "text-xs font-medium text-warning-foreground"}>{i.ok ? "Configuré" : "Manquant"}</span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
