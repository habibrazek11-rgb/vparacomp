import { X509Certificate } from "node:crypto";
import tls from "node:tls";
import { Agent, fetch as undiciFetch, type Dispatcher, type Response } from "undici";
import { env } from "../env";
import { safeDispatcher, safeLookup } from "../scraper/http";
import { assertSafeOutboundUrl } from "../security/url";
import { parseSanteAccessCatalogue, type SupplierRow } from "./parse";

/**
 * Read-only client for the Santé Access B2B portal (b2b.santeaccess.tn),
 * using VeraPara's own customer account (SANTEACCESS_LOGIN / _PASSWORD).
 *
 * It logs in, downloads the full catalogue in ONE request (the portal's own
 * search page with the SQL wildcard "%", ~10 800 rows, ~17 MB) and logs out.
 * It never calls the cart/order endpoints.
 */

export const SANTEACCESS_BASE = "https://b2b.santeaccess.tn";
const ALLOWED_HOSTS = ["b2b.santeaccess.tn"];
const MAX_BODY = 64 * 1024 * 1024;

export class SupplierAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SupplierAuthError";
  }
}

export function santeAccessConfigured(): boolean {
  const e = env();
  return Boolean(e.SANTEACCESS_LOGIN && e.SANTEACCESS_PASSWORD);
}

/**
 * The portal's server sends its certificate without the intermediate
 * (incomplete chain). Browsers repair this through the certificate's AIA
 * "CA Issuers" URL; we do the same instead of disabling verification:
 * download the issuer, check it really issued the leaf, then verify the
 * full chain normally against the system roots plus that intermediate.
 */
let repairedDispatcher: Promise<Dispatcher> | null = null;

async function aiaRepairedDispatcher(host: string): Promise<Dispatcher> {
  const leaf = await new Promise<tls.PeerCertificate>((resolve, reject) => {
    // Handshake only to read the presented certificate; no data is sent on this socket.
    const sock = tls.connect({ host, port: 443, servername: host, rejectUnauthorized: false }, () => {
      const cert = sock.getPeerCertificate(false);
      sock.end();
      resolve(cert);
    });
    sock.setTimeout(15_000, () => sock.destroy(new Error("TLS timeout")));
    sock.on("error", reject);
  });
  // Walk up the AIA chain (e.g. YR1 → Root YR cross-signed by ISRG Root X1),
  // checking each link, until a certificate issued by a trusted root.
  const trusted = trustedRoots();
  const chain: X509Certificate[] = [];
  let child = new X509Certificate(leaf.raw);
  for (let depth = 0; depth < 4; depth++) {
    if (trusted.some((r) => child.checkIssued(r) && child.verify(r.publicKey))) break;
    const aia = child.infoAccess?.match(/CA Issuers - URI:(\S+)/)?.[1];
    if (!aia || !/^https?:\/\//.test(aia)) throw new Error("Chaîne TLS incomplète et aucune URL AIA pour la réparer");
    const res = await undiciFetch(aia, { dispatcher: safeDispatcher, signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`Certificat intermédiaire introuvable (HTTP ${res.status})`);
    const issuer = new X509Certificate(Buffer.from(await res.arrayBuffer()));
    if (!child.checkIssued(issuer) || !child.verify(issuer.publicKey)) throw new Error("Certificat AIA invalide pour cette chaîne");
    chain.push(issuer);
    child = issuer;
  }
  return new Agent({
    connect: { lookup: safeLookup as never, timeout: 15_000, ca: [...trusted.map((c) => c.toString()), ...chain.map((c) => c.toString())] },
    keepAliveTimeout: 10_000,
  });
}

/** Node's bundled roots plus the operating system's store when available (Node ≥ 22.15). */
function trustedRoots(): X509Certificate[] {
  const pems = new Set<string>(tls.rootCertificates);
  try {
    const getCa = (tls as unknown as { getCACertificates?: (t: string) => string[] }).getCACertificates;
    for (const c of getCa?.("system") ?? []) pems.add(c);
  } catch {
    /* system store unavailable */
  }
  const out: X509Certificate[] = [];
  for (const p of pems) {
    try {
      out.push(new X509Certificate(p));
    } catch {
      /* skip unparsable */
    }
  }
  return out;
}

function isIncompleteChain(err: unknown): boolean {
  const code = (err as { cause?: { code?: string } })?.cause?.code;
  return code === "UNABLE_TO_VERIFY_LEAF_SIGNATURE" || code === "UNABLE_TO_GET_ISSUER_CERT_LOCALLY";
}

export class Session {
  private cookies = new Map<string, string>();
  private dispatcher: Dispatcher = safeDispatcher;
  constructor(private readonly userAgent: string, private readonly timeoutMs: number) {}

  private store(res: Response) {
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(";");
      const i = pair.indexOf("=");
      if (i > 0) this.cookies.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
    }
  }

  private async fetch(url: URL, method: string, body: string | undefined): Promise<Response> {
    const send = () =>
      undiciFetch(url.toString(), {
        method,
        body,
        dispatcher: this.dispatcher,
        redirect: "manual",
        signal: AbortSignal.timeout(this.timeoutMs),
        headers: {
          "user-agent": this.userAgent,
          accept: "text/html,application/xhtml+xml,*/*;q=0.8",
          "accept-language": "fr-TN,fr;q=0.9",
          ...(body ? { "content-type": "application/x-www-form-urlencoded" } : {}),
          ...(this.cookies.size ? { cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ") } : {}),
        },
      });
    try {
      return await send();
    } catch (err) {
      if (!isIncompleteChain(err) || this.dispatcher !== safeDispatcher) throw err;
      repairedDispatcher ??= aiaRepairedDispatcher(url.hostname).catch((e) => {
        repairedDispatcher = null;
        throw e;
      });
      this.dispatcher = await repairedDispatcher;
      return send();
    }
  }

  /** An article photo from the portal's media folder (images only, 3 MB at most). */
  async image(path: string): Promise<Buffer> {
    const safe = await assertSafeOutboundUrl(new URL(path, SANTEACCESS_BASE).toString(), ALLOWED_HOSTS);
    if (!safe.pathname.startsWith("/media/")) throw new Error("Chemin d’image inattendu");
    const res = await this.fetch(safe, "GET", undefined);
    this.store(res);
    if (res.status !== 200 || !/^image\//.test(res.headers.get("content-type") ?? "")) {
      await res.body?.cancel();
      throw new Error(`Image indisponible (HTTP ${res.status})`);
    }
    return readBytes(res, 3_000_000);
  }

  async request(path: string, init: { method?: "GET" | "POST"; form?: Record<string, string> } = {}): Promise<{ url: string; status: number; body: string }> {
    let url = new URL(path, SANTEACCESS_BASE).toString();
    let method = init.method ?? "GET";
    let body: string | undefined = init.form ? new URLSearchParams(init.form).toString() : undefined;
    for (let hop = 0; hop < 6; hop++) {
      const safe = await assertSafeOutboundUrl(url, ALLOWED_HOSTS);
      const res = await this.fetch(safe, method, body);
      this.store(res);
      const location = res.headers.get("location");
      if (res.status >= 300 && res.status < 400 && location) {
        await res.body?.cancel();
        url = new URL(location, safe).toString();
        method = "GET";
        body = undefined;
        continue;
      }
      const text = await readLimited(res, MAX_BODY);
      if (res.status >= 400) throw new Error(`HTTP ${res.status} pour ${url}`);
      return { url, status: res.status, body: text };
    }
    throw new Error("Trop de redirections");
  }
}

async function readBytes(res: Response, max: number): Promise<Buffer> {
  if (!res.body) return Buffer.alloc(0);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      throw new Error("Image trop volumineuse");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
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

const isLoggedIn = (html: string) => /D[ée]connexion/.test(html) && !/id="loginform"/.test(html);

export async function fetchSanteAccessCatalogue(log: (msg: string) => void = () => {}): Promise<SupplierRow[]> {
  const e = env();
  if (!e.SANTEACCESS_LOGIN || !e.SANTEACCESS_PASSWORD) {
    throw new SupplierAuthError("SANTEACCESS_LOGIN / SANTEACCESS_PASSWORD non configurés");
  }
  const ua = e.SCRAPER_CONTACT_URL ? `${e.SCRAPER_USER_AGENT} ${e.SCRAPER_CONTACT_URL}` : e.SCRAPER_USER_AGENT;
  const s = new Session(ua, Math.max(e.SCRAPER_TIMEOUT_MS, 120_000));

  await s.request("/login/");
  const after = await s.request("/login/", { method: "POST", form: { c: "", login: e.SANTEACCESS_LOGIN, password: e.SANTEACCESS_PASSWORD } });
  if (!isLoggedIn(after.body)) throw new SupplierAuthError("Connexion refusée par Santé Access (identifiant ou mot de passe incorrect ?)");
  log("Connecté à Santé Access");

  try {
    const page = await s.request("/recherche/?inputSearchProduct=%25");
    if (!isLoggedIn(page.body)) throw new SupplierAuthError("Session Santé Access expirée pendant la lecture du catalogue");
    const rows = parseSanteAccessCatalogue(page.body);
    log(`${rows.length} article(s) lus (${Math.round(page.body.length / 1e6)} Mo)`);
    if (rows.length < 100) throw new Error(`Catalogue anormalement court (${rows.length} articles) : format du site modifié ?`);
    return rows;
  } finally {
    // The portal's logout link is the login page itself.
    await s.request("/login/").catch(() => undefined);
  }
}
