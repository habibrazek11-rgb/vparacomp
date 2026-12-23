const rtf = new Intl.RelativeTimeFormat("fr", { numeric: "auto" });
const dateFmt = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", year: "numeric" });
const dateTimeFmt = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

export function relativeTime(date: Date | string | null | undefined, now = Date.now()): string {
  if (!date) return "jamais";
  const d = typeof date === "string" ? new Date(date) : date;
  const diff = (d.getTime() - now) / 1000;
  const abs = Math.abs(diff);
  if (abs < 60) return "à l'instant";
  if (abs < 3600) return rtf.format(Math.round(diff / 60), "minute");
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), "hour");
  if (abs < 86400 * 30) return rtf.format(Math.round(diff / 86400), "day");
  return dateFmt.format(d);
}

export function formatDate(date: Date | string | null | undefined): string {
  if (!date) return "—";
  return dateFmt.format(typeof date === "string" ? new Date(date) : date);
}

export function formatDateTime(date: Date | string | null | undefined): string {
  if (!date) return "—";
  return dateTimeFmt.format(typeof date === "string" ? new Date(date) : date);
}

export function formatDuration(ms: number | null | undefined): string {
  if (!ms && ms !== 0) return "—";
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ${s % 60 ? `${s % 60} s` : ""}`.trim();
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}

export function formatNumber(n: number | null | undefined): string {
  if (n === null || n === undefined) return "—";
  return n.toLocaleString("fr-FR").replace(/\u202f|\u00a0/g, " ");
}

export function formatSize(value: number | null | undefined, unit: string | null | undefined): string | null {
  if (!value || !unit) return null;
  if (unit === "ml" && value >= 1000) return `${value / 1000} L`;
  if (unit === "g" && value >= 1000) return `${value / 1000} kg`;
  return `${value} ${unit === "unit" ? "u." : unit}`;
}

/** True when the price was not verified within the configured window. */
export function isStale(checkedAt: Date | string | null | undefined, staleAfterHours = 72, now = Date.now()): boolean {
  if (!checkedAt) return true;
  const d = typeof checkedAt === "string" ? new Date(checkedAt) : checkedAt;
  return now - d.getTime() > staleAfterHours * 3600 * 1000;
}
