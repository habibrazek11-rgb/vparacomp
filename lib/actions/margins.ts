"use server";

import { sql } from "drizzle-orm";
import { refresh } from "next/cache";
import { z } from "zod";
import { requireRole } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { rateLimit } from "@/lib/security/rate-limit";
import type { ActionResult } from "./admin";

/**
 * Target margins (share of the selling price) used for the proposed price:
 * product → range → brand → default. Null removes a level's value, so the
 * next one applies. Admin only.
 */

export type MarginScope = { kind: "product" | "line" | "brand"; id: number } | { kind: "default" };

const margin = z.number({ message: "Marge invalide" }).min(0, "Marge négative").max(80, "Marge trop élevée (80 % au plus)").nullable();

const LABEL: Record<MarginScope["kind"], string> = { product: "du produit", line: "de la gamme", brand: "de la marque", default: "par défaut" };

export async function setTargetMarginAction(scope: MarginScope, value: number | null): Promise<ActionResult> {
  try {
    const user = await requireRole("admin");
    const limited = await rateLimit("admin-action", String(user.id), 240, 60);
    if (!limited.ok) throw new Error("Trop d’actions en peu de temps, patientez une minute.");
    const m = margin.parse(value);
    const db = getDb();
    switch (scope.kind) {
      case "product": {
        const id = z.number().int().positive().parse(scope.id);
        await db.execute(sql`
          insert into purchase_terms (product_id, min_margin_percent, updated_by, updated_at) values (${id}, ${m}, ${user.id}, now())
          on conflict (product_id) do update set min_margin_percent = excluded.min_margin_percent, updated_by = excluded.updated_by, updated_at = now()`);
        // Nothing negotiated left: drop the empty row.
        await db.execute(sql`delete from purchase_terms where product_id = ${id} and price_ttc_millimes is null and discount_percent is null
          and promo_buy_qty is null and promo_free_qty is null and min_margin_percent is null and (note is null or note = '')`);
        break;
      }
      case "line": {
        const id = z.number().int().positive().parse(scope.id);
        await db.execute(sql`update product_lines set margin_percent = ${m}, updated_at = now() where id = ${id}`);
        break;
      }
      case "brand": {
        const id = z.number().int().positive().parse(scope.id);
        await db.execute(sql`
          insert into brand_pricing (brand_id, margin_percent, updated_by, updated_at) values (${id}, ${m}, ${user.id}, now())
          on conflict (brand_id) do update set margin_percent = excluded.margin_percent, updated_by = excluded.updated_by, updated_at = now()`);
        break;
      }
      case "default": {
        if (m === null) throw new Error("La marge par défaut est obligatoire.");
        await db.execute(sql`
          insert into settings (key, value, description, updated_at) values ('pricing.min_margin_percent', ${JSON.stringify(m)}::jsonb, 'Marge cible par défaut (% du prix de vente)', now())
          on conflict (key) do update set value = excluded.value, updated_at = now()`);
        break;
      }
    }
    refresh();
    return {
      ok: true,
      message: m === null ? `Marge ${LABEL[scope.kind]} retirée : le niveau suivant s’applique.` : `Marge ${LABEL[scope.kind]} : ${String(m).replace(".", ",")} %. Prix proposés recalculés.`,
    };
  } catch (err) {
    const e = err as Error & { digest?: string };
    if (e.digest) throw err;
    if (err instanceof z.ZodError) return { ok: false, error: err.issues[0]?.message ?? "Données invalides" };
    return { ok: false, error: e.message || "Enregistrement impossible" };
  }
}
