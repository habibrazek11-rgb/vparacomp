import { sql } from "drizzle-orm";
import type { Database } from "./client";
import { merchants, settings, suppliers } from "./schema";
import { MERCHANTS } from "../merchants/registry";
import { SUPPLIERS } from "../suppliers/registry";

export const DEFAULT_SETTINGS: Record<string, { value: unknown; description: string }> = {
  "pricing.undercut_percent": {
    value: 1,
    description: "Pourcentage sous le prix minimum concurrent utilisé pour le prix suggéré VeraPara.",
  },
  "pricing.rounding_millimes": {
    value: 100,
    description: "Arrondi (en millimes) appliqué aux prix suggérés.",
  },
  "pricing.raise_gap_percent": {
    value: 5,
    description: "Écart minimal au deuxième prix pour suggérer une hausse lorsque VeraPara est le moins cher.",
  },
  "offers.stale_after_hours": {
    value: 72,
    description: "Au-delà de ce délai sans vérification, un prix est affiché comme ancien.",
  },
  "matching.auto_threshold": {
    value: 0.9,
    description: "Score minimal pour une correspondance automatique.",
  },
  "matching.review_threshold": {
    value: 0.72,
    description: "Score minimal pour proposer une correspondance à la revue manuelle.",
  },
  "pricing.min_margin_percent": {
    value: 15,
    description: "Marge minimale (en % du prix de vente) : un prix suggéré ne descend jamais sous coût d’achat fournisseur + cette marge.",
  },
  "suppliers.auto_threshold": {
    value: 0.86,
    description: "Score minimal pour rattacher automatiquement un article fournisseur à un produit (désignations abrégées).",
  },
  "suppliers.review_threshold": {
    value: 0.66,
    description: "Score minimal pour proposer un article fournisseur à la revue manuelle.",
  },
  "scheduler.enabled": {
    value: true,
    description: "Active la planification automatique des synchronisations.",
  },
};

/** Idempotent seed: merchant configuration + default settings. Never deletes rows. */
export async function seed(db: Database) {
  for (const m of MERCHANTS) {
    await db
      .insert(merchants)
      .values({
        slug: m.slug,
        name: m.name,
        baseUrl: m.baseUrl,
        allowedHosts: m.allowedHosts,
        platform: m.platform,
        adapterKey: m.adapterKey,
        isOwnStore: m.isOwnStore ?? false,
        requestDelayMs: m.requestDelayMs,
        maxConcurrency: m.maxConcurrency,
        notes: m.notes ?? null,
      })
      .onConflictDoUpdate({
        target: merchants.slug,
        // Only static configuration is refreshed; admin-editable settings are preserved.
        set: {
          name: m.name,
          baseUrl: m.baseUrl,
          allowedHosts: m.allowedHosts,
          platform: m.platform,
          adapterKey: m.adapterKey,
          isOwnStore: m.isOwnStore ?? false,
          notes: m.notes ?? null,
          updatedAt: sql`now()`,
        },
      });
  }
  for (const sup of SUPPLIERS) {
    await db
      .insert(suppliers)
      .values({ slug: sup.slug, name: sup.name, baseUrl: sup.baseUrl, adapterKey: sup.adapterKey })
      .onConflictDoUpdate({ target: suppliers.slug, set: { name: sup.name, baseUrl: sup.baseUrl, adapterKey: sup.adapterKey, updatedAt: sql`now()` } });
  }
  for (const [key, { value, description }] of Object.entries(DEFAULT_SETTINGS)) {
    await db.insert(settings).values({ key, value, description }).onConflictDoNothing();
  }
}
