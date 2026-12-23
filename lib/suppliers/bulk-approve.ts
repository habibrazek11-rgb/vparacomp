import { sql } from "drizzle-orm";
import type { Database } from "@/lib/db/client";

/** Minimum score for a proposal to count as "sûre". */
export const SAFE_PROPOSAL_SCORE = 0.8;

/**
 * Pending supplier proposals that can be validated in one go: VeraPara
 * product, only one proposal for it, no supplier article already linked to it,
 * score ≥ SAFE_PROPOSAL_SCORE, same brand and no doubt at all among the reasons (only
 * "même …" / "mots de l’article retrouvés"). With dryRun, nothing is written.
 */
export async function approveSafeSupplierProposals(db: Database, opts: { dryRun?: boolean } = {}): Promise<{ count: number; ids: number[] }> {
  const safe = sql`
    select si.id
    from supplier_items si
    where si.status = 'active' and si.match_status = 'pending_review' and si.candidate_product_id is not null
      and si.match_confidence >= ${SAFE_PROPOSAL_SCORE}
      and jsonb_typeof(si.match_reasons) = 'array' and jsonb_array_length(si.match_reasons) > 0
      and si.match_reasons ? 'même marque'
      and not exists (
        select 1 from jsonb_array_elements_text(si.match_reasons) r(t)
        where r.t !~ '^(même |mots de l’article retrouvés)'
      )
      and exists (
        select 1 from merchant_offers o join merchants m on m.id = o.merchant_id
        where m.is_own_store and o.status = 'active' and o.product_id = si.candidate_product_id
      )
      and not exists (
        select 1 from supplier_items x
        where x.id <> si.id and x.status = 'active' and x.supplier_id = si.supplier_id
          and (x.product_id = si.candidate_product_id or (x.match_status = 'pending_review' and x.candidate_product_id = si.candidate_product_id))
      )`;
  if (opts.dryRun) {
    const res = await db.execute<{ id: number }>(safe);
    return { count: res.rows.length, ids: res.rows.map((r) => r.id) };
  }
  const res = await db.execute<{ id: number }>(sql`
    update supplier_items set product_id = candidate_product_id, candidate_product_id = null,
      match_status = 'manual', match_method = 'manual', updated_at = now()
    where id in (${safe}) and match_status = 'pending_review'
    returning id`);
  return { count: res.rows.length, ids: res.rows.map((r) => r.id) };
}
