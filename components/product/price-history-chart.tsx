"use client";

import { LineChart as LineIcon, Table2 } from "lucide-react";
import { useMemo, useState } from "react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { cn } from "@/lib/utils";

export interface HistorySeries {
  slug: string;
  name: string;
  color: string;
}

export interface HistoryInput {
  day: string;
  merchant_slug: string;
  price: number | null;
}

const RANGES = [
  { days: 30, label: "30 j" },
  { days: 90, label: "3 mois" },
  { days: 180, label: "6 mois" },
] as const;

const fmt = (m: number) =>
  (m / 1000).toLocaleString("fr-FR", { minimumFractionDigits: 3, maximumFractionDigits: 3 }).replace(/\u202f|\u00a0/g, " ") + " DT";
const fmtAxis = (m: number) => (m / 1000).toLocaleString("fr-FR", { maximumFractionDigits: m % 1000 ? 1 : 0 });
const dayLabel = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short" });
const fullDay = new Intl.DateTimeFormat("fr-FR", { weekday: "short", day: "numeric", month: "long", year: "numeric" });

function addDays(iso: string, n: number) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/**
 * Prices are recorded only when they change, so each merchant's last known
 * price is carried forward day by day (step line). A day where the offer was
 * unavailable is a gap, never an interpolated price.
 */
function buildRows(points: HistoryInput[], series: HistorySeries[], today: string) {
  if (!points.length) return [];
  const byDay = new Map<string, Map<string, number | null>>();
  for (const p of points) {
    if (!byDay.has(p.day)) byDay.set(p.day, new Map());
    byDay.get(p.day)!.set(p.merchant_slug, p.price);
  }
  const first = points.reduce((a, p) => (p.day < a ? p.day : a), points[0].day);
  const last: Record<string, number | null | undefined> = {};
  const rows: Array<Record<string, number | string | null>> = [];
  for (let d = first, guard = 0; d <= today && guard < 800; d = addDays(d, 1), guard++) {
    const changes = byDay.get(d);
    if (changes) for (const [slug, price] of changes) last[slug] = price;
    const row: Record<string, number | string | null> = { day: d };
    for (const s of series) row[s.slug] = last[s.slug] ?? null;
    rows.push(row);
  }
  return rows;
}

export function PriceHistoryChart({ points, series, today }: { points: HistoryInput[]; series: HistorySeries[]; today: string }) {
  const [range, setRange] = useState<number>(90);
  const [view, setView] = useState<"chart" | "table">("chart");
  const [hidden, setHidden] = useState<Set<string>>(new Set());

  const allRows = useMemo(() => buildRows(points, series, today), [points, series, today]);
  const rows = useMemo(() => {
    const from = addDays(today, -range);
    return allRows.filter((r) => (r.day as string) >= from);
  }, [allRows, range, today]);
  const visible = series.filter((s) => !hidden.has(s.slug) && rows.some((r) => r[s.slug] !== null));
  const current = Object.fromEntries(series.map((s) => [s.slug, (allRows.at(-1)?.[s.slug] as number | null) ?? null]));

  if (allRows.length < 2) {
    return <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">L’historique se construit à chaque vérification des prix : revenez dans quelques jours.</p>;
  }

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div role="radiogroup" aria-label="Période" className="inline-flex rounded-lg border bg-secondary/50 p-0.5">
          {RANGES.map((r) => (
            <button
              key={r.days}
              role="radio"
              aria-checked={range === r.days}
              onClick={() => setRange(r.days)}
              className={cn("rounded-md px-2.5 py-1 text-xs font-medium transition-colors", range === r.days ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}
            >
              {r.label}
            </button>
          ))}
        </div>
        <div className="inline-flex rounded-lg border bg-secondary/50 p-0.5">
          <ViewButton active={view === "chart"} onClick={() => setView("chart")} icon={<LineIcon className="size-3.5" />} label="Graphique" />
          <ViewButton active={view === "table"} onClick={() => setView("table")} icon={<Table2 className="size-3.5" />} label="Tableau" />
        </div>
      </div>

      {/* Legend: identity never relies on colour alone (name + current price, toggles a series). */}
      <ul className="mb-3 flex flex-wrap gap-x-4 gap-y-1.5" aria-label="Marchands">
        {series.map((s) => {
          const off = hidden.has(s.slug);
          return (
            <li key={s.slug}>
              <button
                aria-pressed={!off}
                onClick={() => setHidden((h) => { const n = new Set(h); if (n.has(s.slug)) n.delete(s.slug); else n.add(s.slug); return n; })}
                className={cn("flex items-center gap-1.5 text-xs", off ? "text-muted-foreground/60 line-through" : "text-foreground")}
              >
                <span className="h-0.5 w-4 rounded-full" style={{ backgroundColor: s.color, opacity: off ? 0.35 : 1 }} aria-hidden />
                {s.name}
                {current[s.slug] !== null ? <span className="text-muted-foreground tabular">{fmt(current[s.slug] as number)}</span> : null}
              </button>
            </li>
          );
        })}
      </ul>

      {view === "chart" ? (
        <div className="h-64 w-full sm:h-72" role="img" aria-label="Évolution des prix par marchand (voir la vue tableau pour les valeurs)">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={rows} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
              <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="0" />
              <XAxis
                dataKey="day"
                tickFormatter={(d: string) => dayLabel.format(new Date(`${d}T00:00:00Z`))}
                tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
                tickLine={false}
                axisLine={{ stroke: "var(--border)" }}
                minTickGap={40}
              />
              <YAxis
                tickFormatter={fmtAxis}
                tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
                tickLine={false}
                axisLine={false}
                width={48}
                domain={["auto", "auto"]}
                unit=""
              />
              <Tooltip
                content={(p) => <ChartTooltip active={p.active} payload={p.payload} label={p.label} series={series} />}
                cursor={{ stroke: "var(--muted-foreground)", strokeWidth: 1, strokeDasharray: "3 3" }}
                isAnimationActive={false}
              />
              {visible.map((s) => (
                <Line
                  key={s.slug}
                  dataKey={s.slug}
                  name={s.name}
                  type="stepAfter"
                  stroke={s.color}
                  strokeWidth={2}
                  dot={false}
                  activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--card)" }}
                  connectNulls={false}
                  isAnimationActive={false}
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <HistoryTable rows={rows} series={series} />
      )}
      <p className="mt-2 text-[11px] text-muted-foreground">Prix en dinars (DT). Une interruption de courbe signifie que le produit était indisponible chez ce marchand.</p>
    </div>
  );
}

function ViewButton({ active, onClick, icon, label }: { active: boolean; onClick: () => void; icon: React.ReactNode; label: string }) {
  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      className={cn("flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium", active ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}
    >
      {icon}
      {label}
    </button>
  );
}

type TooltipEntry = { value?: unknown; dataKey?: unknown; name?: unknown };

function ChartTooltip({ active, payload, label, series }: { active?: boolean; payload?: ReadonlyArray<TooltipEntry>; label?: unknown; series: HistorySeries[] }) {
  if (!active || !payload?.length) return null;
  const items = payload
    .filter((p) => typeof p.value === "number")
    .sort((a, b) => (a.value as number) - (b.value as number));
  const bySlug = new Map(series.map((s) => [s.slug, s]));
  return (
    <div className="min-w-44 rounded-lg border bg-popover px-3 py-2 text-xs shadow-md">
      <p className="mb-1.5 font-medium text-foreground first-letter:uppercase">{fullDay.format(new Date(`${label}T00:00:00Z`))}</p>
      <ul className="space-y-1">
        {items.map((p) => {
          const s = bySlug.get(String(p.dataKey));
          return (
            <li key={String(p.dataKey)} className="flex items-center justify-between gap-4">
              <span className="flex items-center gap-1.5 text-muted-foreground">
                <span className="size-2 rounded-full" style={{ backgroundColor: s?.color }} aria-hidden />
                {s?.name ?? String(p.name)}
              </span>
              <span className="font-semibold text-foreground tabular">{fmt(p.value as number)}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function HistoryTable({ rows, series }: { rows: Array<Record<string, number | string | null>>; series: HistorySeries[] }) {
  // Only days where at least one price changed, newest first.
  const changed = rows.filter((r, i) => i === 0 || series.some((s) => r[s.slug] !== rows[i - 1][s.slug])).reverse();
  return (
    <div className="max-h-72 overflow-auto rounded-lg border">
      <table className="w-full text-xs">
        <caption className="sr-only">Historique des prix par marchand</caption>
        <thead className="sticky top-0 bg-secondary">
          <tr>
            <th scope="col" className="px-3 py-2 text-start font-medium">
              Date
            </th>
            {series.map((s) => (
              <th key={s.slug} scope="col" className="px-3 py-2 text-end font-medium whitespace-nowrap">
                {s.name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {changed.map((r) => (
            <tr key={r.day as string} className="border-t">
              <th scope="row" className="px-3 py-1.5 text-start font-normal whitespace-nowrap">
                {dayLabel.format(new Date(`${r.day}T00:00:00Z`))}
              </th>
              {series.map((s) => (
                <td key={s.slug} className="px-3 py-1.5 text-end tabular whitespace-nowrap">
                  {r[s.slug] === null ? <span className="text-muted-foreground">—</span> : fmt(r[s.slug] as number)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
