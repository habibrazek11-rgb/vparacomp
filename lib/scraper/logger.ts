import type { Database } from "../db/client";
import { scrapingLogs } from "../db/schema";

type Level = "debug" | "info" | "warn" | "error";

/** Buffered job logger persisted in scraping_logs (debug lines stay on the console). */
export class JobLogger {
  private buffer: (typeof scrapingLogs.$inferInsert)[] = [];
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly db: Database,
    private readonly jobId: number | null,
    private readonly merchantId: number | null,
    private readonly opts: { console?: boolean; verbose?: boolean } = {},
  ) {}

  log = (level: Level, message: string, context?: Record<string, unknown> & { url?: string }) => {
    if (this.opts.console !== false && (level !== "debug" || this.opts.verbose)) {
      const prefix = level === "error" ? "✗" : level === "warn" ? "!" : "•";
      console.log(`${prefix} [${level}] ${message}${context?.url ? ` — ${context.url}` : ""}`);
    }
    if (level === "debug") return;
    const { url, ...rest } = context ?? {};
    this.buffer.push({
      jobId: this.jobId,
      merchantId: this.merchantId,
      level,
      message: message.slice(0, 2000),
      url: typeof url === "string" ? url : null,
      context: Object.keys(rest).length ? rest : null,
    });
    if (this.buffer.length >= 50) void this.flush();
    else if (!this.timer) this.timer = setTimeout(() => void this.flush(), 2000);
  };

  async flush() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (!this.buffer.length) return;
    const batch = this.buffer.splice(0, this.buffer.length);
    try {
      await this.db.insert(scrapingLogs).values(batch);
    } catch (err) {
      console.error("[logger] could not persist logs:", (err as Error).message);
    }
  }
}
