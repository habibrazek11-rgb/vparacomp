import { NextResponse, type NextRequest } from "next/server";
import { getCurrentUser, hasRole } from "@/lib/auth/session";
import { getComparisonForExport, getMissingFromOwnStore, parseComparisonFilters } from "@/lib/queries/admin";
import { getPricingBoardForExport, parseBoardFilters } from "@/lib/queries/pricing";
import { getSupplierComparisonForExport, parseSupplierFilters } from "@/lib/queries/suppliers";
import { clientIp, rateLimit } from "@/lib/security/rate-limit";

function millimesToTnd(v: number | null | undefined) {
  return v === null || v === undefined ? "" : (v / 1000).toFixed(3);
}

/** RFC 4180 field; also neutralises spreadsheet formula injection. */
function csvField(v: unknown): string {
  let s = v === null || v === undefined ? "" : String(v);
  // A plain number ("-30.374") cannot be a formula: keep it numeric for Excel.
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function toCsv(header: string[], rows: unknown[][]) {
  // Semicolon separator + BOM: opens correctly in Excel with French locale.
  return "\uFEFF" + [header, ...rows].map((r) => r.map(csvField).join(";")).join("\r\n") + "\r\n";
}

const POSITION_LABEL = { cheapest: "VeraPara moins cher", equal: "Égalité", beaten: "Concurrent moins cher", alone: "Sans concurrent" } as const;
const ACTION_LABEL = { lower: "Baisser", raise: "Augmenter", keep: "Conserver", none: "" } as const;

export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!hasRole(user, "analyst")) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const limited = await rateLimit("export", String(user.id) + (await clientIp()), 30, 60 * 10);
  if (!limited.ok) return NextResponse.json({ error: "rate_limited" }, { status: 429 });

  const sp = Object.fromEntries(req.nextUrl.searchParams.entries());
  const kind = sp.kind === "missing" ? "missing" : sp.kind === "suppliers" ? "suppliers" : sp.kind === "tarifs" ? "tarifs" : "comparison";
  const stamp = new Date().toISOString().slice(0, 10);
  let body: string;
  if (sp.kind === "tarifs") {
    const { merchants, items } = await getPricingBoardForExport(parseBoardFilters(sp));
    const PRICING_ACTION = { lower: "Baisser", raise: "Augmenter", keep: "Conserver", list: "À référencer", none: "" } as const;
    body = toCsv(
      [
        "Produit", "Marque", "Code Santé Access", "Prix achat HT (TND)", "TVA (%)", "Prix achat TTC (TND)", "Remise achat (%)", "Promotion achat", "Conditions négociées",
        "Coût net (TND)", "Prix VeraPara (TND)", "Marge actuelle (%)",
        ...merchants.map((m) => `${m.name} (TND)`),
        "Min marché (TND)", "Prix proposé (TND)", "Écart (TND)", "Action", "Marge proposée (%)", "Note", "URL VeraPara",
      ],
      items.map((r) => {
        const byStore = new Map<string, { price: number; available: boolean }>();
        for (const c of r.competitors ?? []) {
          const prev = byStore.get(c.slug);
          if (!prev || (c.available && !prev.available) || (c.available === prev.available && c.price < prev.price)) byStore.set(c.slug, c);
        }
        const negotiated = r.terms_ttc !== null || r.terms_discount !== null || r.terms_promo_buy !== null || r.terms_min_margin !== null;
        return [
          r.name,
          r.brand,
          r.supplier_code,
          millimesToTnd(r.supplier_ht),
          r.supplier_vat ?? "",
          millimesToTnd(r.cost_ttc),
          r.discount || "",
          r.promo_buy && r.promo_free ? `${r.promo_buy}+${r.promo_free}` : "",
          negotiated ? "oui" : "",
          millimesToTnd(r.cost),
          millimesToTnd(r.own_price),
          r.suggestion.marginPercent ?? "",
          ...merchants.map((m) => {
            const c = byStore.get(m.slug);
            return c ? `${millimesToTnd(c.price)}${c.available ? "" : " (rupture)"}` : "";
          }),
          millimesToTnd(r.market_min),
          millimesToTnd(r.suggestion.suggestedMillimes),
          millimesToTnd(r.deltaMillimes),
          PRICING_ACTION[r.suggestion.action],
          r.suggestion.suggestedMarginPercent ?? "",
          r.terms_note,
          r.own_url,
        ];
      }),
    );
  } else if (kind === "suppliers") {
    const items = await getSupplierComparisonForExport(parseSupplierFilters(sp));
    const SUPPLIER_ACTION = { lower: "Baisser", raise: "Augmenter", keep: "Conserver", list: "À référencer", none: "" } as const;
    body = toCsv(
      [
        "Code fournisseur", "Désignation fournisseur", "Disponibilité", "Prix HT (TND)", "TVA (%)", "Prix TTC (TND)", "Promotion", "Coût réel TTC (TND)",
        "Produit rapproché", "Marque", "Correspondance", "Prix VeraPara (TND)", "Marge VeraPara (TND)", "Marge VeraPara (%)",
        "Min marché (TND)", "Concurrent le moins cher", "Concurrents", "Marge au prix marché (TND)", "Prix suggéré (TND)", "Action", "Marge au prix suggéré (%)", "URL VeraPara", "URL concurrent",
      ],
      items.map((r) => [
        r.code,
        r.title,
        r.availability === "in_stock" ? (r.stock_limited ? "stock limité" : "disponible") : "non disponible",
        millimesToTnd(r.price_ht),
        r.vat_percent ?? "",
        millimesToTnd(r.price_ttc),
        r.promo_buy ? `${r.promo_buy}+${r.promo_free}` : "",
        millimesToTnd(r.cost),
        r.product_name,
        r.brand_name,
        r.match_status,
        millimesToTnd(r.own_price),
        millimesToTnd(r.suggestion.marginMillimes),
        r.suggestion.marginPercent ?? "",
        millimesToTnd(r.market_min),
        r.cheapest_merchant,
        r.competitor_count,
        millimesToTnd(r.market_margin),
        millimesToTnd(r.suggestion.suggestedMillimes),
        SUPPLIER_ACTION[r.suggestion.action],
        r.suggestion.suggestedMarginPercent ?? "",
        r.own_url,
        r.cheapest_url,
      ]),
    );
  } else if (kind === "missing") {
    const rows: unknown[][] = [];
    for (let page = 1; page <= 100; page++) {
      const r = await getMissingFromOwnStore({ page, q: sp.q?.slice(0, 120) }, 500);
      for (const p of r.items) rows.push([p.name, p.brand_name, p.offer_count, p.in_stock_offer_count, millimesToTnd(p.min_price_millimes), millimesToTnd(p.max_price_millimes), p.slug]);
      if (page >= r.pageCount) break;
    }
    body = toCsv(["Produit", "Marque", "Offres", "Offres en stock", "Prix min (TND)", "Prix max (TND)", "Slug"], rows);
  } else {
    const items = await getComparisonForExport(parseComparisonFilters(sp));
    body = toCsv(
      ["Produit", "Marque", "Prix VeraPara (TND)", "En stock VeraPara", "Min marché (TND)", "Max marché (TND)", "Concurrent le moins cher", "Concurrents", "Écart (TND)", "Écart (%)", "Position", "Action suggérée", "Prix suggéré (TND)", "URL VeraPara", "URL concurrent"],
      items.map((r) => [
        r.name,
        r.brand_name,
        millimesToTnd(r.own_price),
        r.own_available ? "oui" : "non",
        millimesToTnd(r.market_min),
        millimesToTnd(r.market_max),
        r.cheapest_merchant,
        r.competitor_count,
        millimesToTnd(r.suggestion.diffMillimes),
        r.suggestion.diffPercent ?? "",
        POSITION_LABEL[r.suggestion.position],
        ACTION_LABEL[r.suggestion.action],
        millimesToTnd(r.suggestion.suggestedMillimes),
        r.own_url,
        r.cheapest_url,
      ]),
    );
  }
  return new NextResponse(body, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="verapara-${kind}-${stamp}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
