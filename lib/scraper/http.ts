import { lookup as dnsLookup } from "node:dns";
import { Agent, fetch as undiciFetch, type Response } from "undici";
import { env } from "../env";
import { assertSafeOutboundUrl, isPrivateIp, UnsafeUrlError } from "../security/url";
import { RobotsTxt } from "./robots";

export class BlockedError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = "BlockedError";
  }
}

export class DisallowedError extends Error {
  constructor(readonly url: string) {
    super(`Refusé par robots.txt : ${url}`);
    this.name = "DisallowedError";
  }
}

export class HttpError extends Error {
  constructor(readonly status: number, readonly url: string) {
    super(`HTTP ${status} pour ${url}`);
    this.name = "HttpError";
  }
}

export interface FetchResult {
  url: string;
  status: number;
  body: string;
  contentType: string;
  headers: Record<string, string>;
}

export interface RequestInit2 {
  accept?: string;
  skipRobots?: boolean;
  headers?: Record<string, string>;
}

export interface HttpClientOptions {
  allowedHosts: string[];
  requestDelayMs: number;
  maxConcurrency: number;
  timeoutMs?: number;
  maxRetries?: number;
  userAgent?: string;
  signal?: AbortSignal;
  maxBodyBytes?: number;
  onRetry?: (info: { url: string; attempt: number; reason: string; waitMs: number }) => void;
}

/** DNS lookup that refuses private addresses at connect time (prevents DNS rebinding). */
function safeLookup(
  hostname: string,
  options: object,
  callback: (err: NodeJS.ErrnoException | null, address: string | { address: string; family: number }[], family?: number) => void,
) {
  dnsLookup(hostname, { ...(options as object), all: true }, (err, addresses) => {
    if (err) return callback(err, []);
    const list = addresses as { address: string; family: number }[];
    const bad = list.find((a) => isPrivateIp(a.address));
    if (bad || !list.length) {
      return callback(Object.assign(new Error(`Blocked private address for ${hostname}`), { code: "EBLOCKED" }), []);
    }
    const opts = options as { all?: boolean };
    if (opts.all) callback(null, list);
    else callback(null, list[0].address, list[0].family);
  });
}

const agent = new Agent({
  connect: { lookup: safeLookup as never, timeout: 15_000 },
  keepAliveTimeout: 10_000,
  connections: 16,
});

const ANTI_BOT_MARKERS = [
  /cf-chl-|challenge-platform|cf_chl_opt/i,
  /<title>\s*(just a moment|attention required|access denied|un instant)/i,
  /g-recaptcha|h-captcha|hcaptcha\.com|captcha-delivery|datadome/i,
  /sucuri website firewall|wordfence.*blocked|incapsula incident/i,
];

const RETRYABLE = new Set([408, 425, 429, 500, 502, 503, 504, 520, 521, 522, 524]);

class Semaphore {
  private queue: (() => void)[] = [];
  private active = 0;
  constructor(private readonly max: number) {}
  async acquire() {
    if (this.active < this.max) {
      this.active++;
      return;
    }
    await new Promise<void>((r) => this.queue.push(r));
    this.active++;
  }
  release() {
    this.active--;
    const next = this.queue.shift();
    if (next) next();
  }
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const t = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(t);
        reject(signal.reason);
      },
      { once: true },
    );
  });

export class HttpClient {
  private readonly robots = new Map<string, Promise<RobotsTxt | null>>();
  private readonly lastRequestAt = new Map<string, number>();
  private readonly crawlDelayMs = new Map<string, number>();
  private readonly sem: Semaphore;
  private readonly ua: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly maxBody: number;
  requestCount = 0;

  constructor(private readonly opts: HttpClientOptions) {
    const e = env();
    this.ua = opts.userAgent ?? (e.SCRAPER_CONTACT_URL ? `${e.SCRAPER_USER_AGENT} ${e.SCRAPER_CONTACT_URL}` : e.SCRAPER_USER_AGENT);
    this.timeoutMs = opts.timeoutMs ?? e.SCRAPER_TIMEOUT_MS;
    this.maxRetries = opts.maxRetries ?? e.SCRAPER_MAX_RETRIES;
    this.maxBody = opts.maxBodyBytes ?? 20 * 1024 * 1024;
    this.sem = new Semaphore(Math.max(1, opts.maxConcurrency));
  }

  get userAgent() {
    return this.ua;
  }

  async getRobots(origin: string): Promise<RobotsTxt | null> {
    let p = this.robots.get(origin);
    if (!p) {
      p = (async () => {
        try {
          const res = await this.rawFetch(`${origin}/robots.txt`, { skipRobots: true });
          if (res.status >= 200 && res.status < 300) {
            const robots = new RobotsTxt(res.body);
            const delay = robots.crawlDelaySeconds(this.ua);
            if (delay) this.crawlDelayMs.set(new URL(origin).host, Math.min(delay, 60) * 1000);
            return robots;
          }
          if (res.status >= 400 && res.status < 500) return null; // no robots.txt = no restriction
          // 5xx: be conservative and treat the whole site as disallowed (RFC 9309 §2.3.1.4)
          return new RobotsTxt("User-agent: *\nDisallow: /");
        } catch (err) {
          if (err instanceof BlockedError) throw err;
          return new RobotsTxt("User-agent: *\nDisallow: /");
        }
      })();
      this.robots.set(origin, p);
    }
    return p;
  }

  async isAllowed(url: string): Promise<boolean> {
    const u = new URL(url);
    const robots = await this.getRobots(u.origin);
    return robots ? robots.isAllowed(url, this.ua) : true;
  }

  private async throttle(host: string) {
    const minGap = Math.max(this.opts.requestDelayMs, this.crawlDelayMs.get(host) ?? 0);
    for (;;) {
      const last = this.lastRequestAt.get(host) ?? 0;
      const wait = last + minGap - Date.now();
      if (wait <= 0) break;
      await sleep(wait, this.opts.signal);
    }
    this.lastRequestAt.set(host, Date.now());
  }

  /** GET a URL with robots, SSRF, throttling, retries and anti-bot detection. */
  async get(url: string, init: RequestInit2 = {}): Promise<FetchResult> {
    if (!init.skipRobots && !(await this.isAllowed(url))) throw new DisallowedError(url);
    return this.rawFetch(url, init);
  }

  /**
   * Render a page in a headless browser (stores that need JavaScript).
   * Same robots.txt, allow-list, throttling and anti-bot rules as get();
   * requires SCRAPER_ENABLE_BROWSER (see ./browser.ts).
   */
  async render(url: string): Promise<FetchResult> {
    if (!(await this.isAllowed(url))) throw new DisallowedError(url);
    const safe = await assertSafeOutboundUrl(url, this.opts.allowedHosts);
    await this.sem.acquire();
    try {
      await this.throttle(safe.host);
      this.requestCount++;
      const { renderWithBrowser } = await import("./browser");
      const res = await renderWithBrowser(safe.toString(), { allowedHosts: this.opts.allowedHosts, userAgent: this.ua, timeoutMs: this.timeoutMs * 2 });
      if (ANTI_BOT_MARKERS.some((r) => r.test(res.body.slice(0, 50_000)))) {
        throw new BlockedError(`Protection anti-robot détectée (rendu navigateur) sur ${res.url}`, res.status);
      }
      if (res.status >= 400) throw new HttpError(res.status, res.url);
      return { url: res.url, status: res.status, body: res.body, contentType: "text/html", headers: {} };
    } finally {
      this.sem.release();
    }
  }

  async getJson<T>(url: string, init: Omit<RequestInit2, "accept"> = {}): Promise<{ data: T; res: FetchResult }> {
    const res = await this.get(url, { accept: "application/json", ...init });
    let data: T;
    try {
      data = JSON.parse(res.body) as T;
    } catch {
      throw new Error(`Réponse JSON invalide pour ${url}`);
    }
    return { data, res };
  }

  private async rawFetch(url: string, init: RequestInit2): Promise<FetchResult> {
    let attempt = 0;
    let redirects = 0;
    let current = url;
    for (;;) {
      attempt++;
      await this.sem.acquire();
      let res: Response | null = null;
      try {
        const safe = await assertSafeOutboundUrl(current, this.opts.allowedHosts);
        await this.throttle(safe.host);
        const timeout = AbortSignal.timeout(this.timeoutMs);
        const signal = this.opts.signal ? AbortSignal.any([timeout, this.opts.signal]) : timeout;
        this.requestCount++;
        res = await undiciFetch(safe.toString(), {
          dispatcher: agent,
          redirect: "manual",
          signal,
          headers: {
            "user-agent": this.ua,
            accept: init.accept ?? "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "accept-language": "fr-TN,fr;q=0.9,en;q=0.6",
            ...init.headers,
          },
        });

        // Manual redirect handling so every hop is re-validated against the allow-list.
        if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
          const next = new URL(res.headers.get("location")!, safe).toString();
          await res.body?.cancel();
          if (++redirects > 5) throw new Error(`Trop de redirections pour ${url}`);
          current = next;
          if (!init.skipRobots && !(await this.isAllowed(current))) throw new DisallowedError(current);
          attempt--; // redirects do not count as retries
          this.sem.release();
          continue;
        }

        const body = await readLimited(res, this.maxBody);
        const contentType = res.headers.get("content-type") ?? "";

        if ((res.status === 403 || res.status === 503 || res.status === 429) && ANTI_BOT_MARKERS.some((r) => r.test(body))) {
          throw new BlockedError(`Protection anti-robot détectée (HTTP ${res.status}) sur ${current}`, res.status);
        }
        if (res.status === 200 && body.length < 20000 && ANTI_BOT_MARKERS.slice(0, 3).some((r) => r.test(body))) {
          throw new BlockedError(`Page de vérification anti-robot reçue sur ${current}`, res.status);
        }

        if (RETRYABLE.has(res.status) && attempt <= this.maxRetries) {
          const retryAfter = parseRetryAfter(res.headers.get("retry-after"));
          const waitMs = retryAfter ?? backoff(attempt);
          this.opts.onRetry?.({ url: current, attempt, reason: `HTTP ${res.status}`, waitMs });
          this.sem.release();
          await sleep(waitMs, this.opts.signal);
          continue;
        }
        if (res.status >= 400) throw new HttpError(res.status, current);
        this.sem.release();
        const headers: Record<string, string> = {};
        res.headers.forEach((v, k) => (headers[k] = v));
        return { url: current, status: res.status, body, contentType, headers };
      } catch (err) {
        this.sem.release();
        if (
          err instanceof BlockedError ||
          err instanceof DisallowedError ||
          err instanceof HttpError ||
          err instanceof UnsafeUrlError ||
          this.opts.signal?.aborted
        ) {
          throw err;
        }
        if (attempt <= this.maxRetries) {
          const waitMs = backoff(attempt);
          this.opts.onRetry?.({ url: current, attempt, reason: (err as Error).message, waitMs });
          await sleep(waitMs, this.opts.signal);
          continue;
        }
        throw err;
      }
    }
  }
}

function backoff(attempt: number) {
  const base = Math.min(30_000, 1000 * 2 ** (attempt - 1));
  return Math.round(base / 2 + Math.random() * (base / 2));
}

function parseRetryAfter(v: string | null): number | null {
  if (!v) return null;
  const n = Number(v);
  if (Number.isFinite(n)) return Math.min(120_000, Math.max(0, n * 1000));
  const d = Date.parse(v);
  return Number.isFinite(d) ? Math.min(120_000, Math.max(0, d - Date.now())) : null;
}

async function readLimited(res: Response, max: number): Promise<string> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      throw new Error(`Réponse trop volumineuse (> ${Math.round(max / 1e6)} Mo)`);
    }
    chunks.push(value);
  }
  return new TextDecoder("utf-8").decode(Buffer.concat(chunks));
}

/** SSRF-safe dispatcher (private addresses refused at connect time), for clients that need POST/cookies. */
export { agent as safeDispatcher, safeLookup };
