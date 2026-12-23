import type { Browser } from "playwright-core";
import { env } from "../env";
import { hostAllowed, parseSafeHttpUrl } from "../security/url";

/**
 * Optional headless rendering for stores whose catalogue is only available
 * after client-side JavaScript. Disabled by default; none of the current
 * merchants needs it (all render their product data server-side).
 *
 * Enable with SCRAPER_ENABLE_BROWSER=true and SCRAPER_BROWSER_PATH pointing to
 * a Chromium/Chrome executable. Callers go through HttpClient.render(), which
 * applies robots.txt, the host allow-list, throttling and anti-bot detection
 * exactly like plain HTTP requests. The browser itself may only contact the
 * merchant's allow-listed hosts (no third-party requests, no private hosts),
 * and images, fonts and media are never downloaded.
 */

let browserPromise: Promise<Browser> | null = null;

export function browserEnabled(): boolean {
  const e = env();
  return e.SCRAPER_ENABLE_BROWSER === "true" && Boolean(e.SCRAPER_BROWSER_PATH);
}

async function getBrowser(): Promise<Browser> {
  if (!browserEnabled()) {
    throw new Error("Rendu navigateur désactivé : définissez SCRAPER_ENABLE_BROWSER=true et SCRAPER_BROWSER_PATH.");
  }
  if (!browserPromise) {
    browserPromise = import("playwright-core").then(({ chromium }) =>
      chromium.launch({ executablePath: env().SCRAPER_BROWSER_PATH, headless: true, args: ["--disable-dev-shm-usage"] }),
    );
    browserPromise.catch(() => (browserPromise = null));
  }
  return browserPromise;
}

export async function renderWithBrowser(
  url: string,
  opts: { allowedHosts: string[]; userAgent: string; timeoutMs: number },
): Promise<{ url: string; status: number; body: string }> {
  const browser = await getBrowser();
  const context = await browser.newContext({ userAgent: opts.userAgent, locale: "fr-TN", javaScriptEnabled: true, serviceWorkers: "block" });
  try {
    await context.route("**/*", (route) => {
      const req = route.request();
      const target = parseSafeHttpUrl(req.url());
      const type = req.resourceType();
      if (!target || !hostAllowed(target.hostname, opts.allowedHosts) || ["image", "media", "font"].includes(type)) return route.abort();
      return route.continue();
    });
    const page = await context.newPage();
    const res = await page.goto(url, { waitUntil: "networkidle", timeout: opts.timeoutMs });
    return { url: page.url(), status: res?.status() ?? 0, body: await page.content() };
  } finally {
    await context.close();
  }
}

export async function closeBrowser() {
  if (!browserPromise) return;
  const p = browserPromise;
  browserPromise = null;
  await (await p).close().catch(() => undefined);
}
