import { SITE } from "@/lib/site";

/** Original wordmark: a price tag folded into a leaf (no third-party branding). */
export function Logo({ compact }: { compact?: boolean }) {
  return (
    <span className="flex items-center gap-2">
      <svg viewBox="0 0 32 32" className="size-8" aria-hidden>
        <rect width="32" height="32" rx="9" className="fill-primary" />
        <path d="M9 17.5 17.5 9H23v5.5L14.5 23z" fill="none" stroke="white" strokeWidth="2.2" strokeLinejoin="round" />
        <circle cx="19.6" cy="12.4" r="1.6" fill="white" />
      </svg>
      {compact ? null : <span className="text-[17px] font-bold tracking-tight">{SITE.name}</span>}
    </span>
  );
}
