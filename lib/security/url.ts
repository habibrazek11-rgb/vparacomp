import { lookup } from "node:dns/promises";
import net from "node:net";

/**
 * SSRF protection for every outbound request made by the scraper:
 * - only http(s)
 * - host must belong to the merchant's allow-list
 * - resolved IPs must be public (no loopback, private, link-local, metadata ranges)
 */

export class UnsafeUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsafeUrlError";
  }
}

export function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    );
  }
  if (net.isIPv6(ip)) {
    const v = ip.toLowerCase();
    if (v === "::1" || v === "::") return true;
    if (v.startsWith("fc") || v.startsWith("fd")) return true; // unique local
    if (v.startsWith("fe8") || v.startsWith("fe9") || v.startsWith("fea") || v.startsWith("feb")) return true; // link-local
    if (v.startsWith("ff")) return true; // multicast
    const mapped = v.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateIp(mapped[1]);
    return false;
  }
  return true;
}

export function hostAllowed(host: string, allowedHosts: string[]): boolean {
  const h = host.toLowerCase().replace(/\.$/, "");
  return allowedHosts.some((a) => a.toLowerCase() === h);
}

/** Synchronous structural check (used for links rendered in the UI too). */
export function parseSafeHttpUrl(raw: string, allowedHosts?: string[]): URL | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  if (u.username || u.password) return null;
  if (net.isIP(u.hostname.replace(/^\[|\]$/g, ""))) return null;
  if (allowedHosts && !hostAllowed(u.hostname, allowedHosts)) return null;
  return u;
}

const dnsCache = new Map<string, { ok: boolean; at: number }>();

/** Full check including DNS resolution, for server-side fetches. */
export async function assertSafeOutboundUrl(raw: string, allowedHosts: string[]): Promise<URL> {
  const u = parseSafeHttpUrl(raw, allowedHosts);
  if (!u) throw new UnsafeUrlError(`URL refusée (hors liste autorisée) : ${raw}`);
  const cached = dnsCache.get(u.hostname);
  if (cached && Date.now() - cached.at < 10 * 60_000) {
    if (!cached.ok) throw new UnsafeUrlError(`Hôte résolu vers une adresse privée : ${u.hostname}`);
    return u;
  }
  const addrs = await lookup(u.hostname, { all: true, verbatim: true });
  const ok = addrs.length > 0 && addrs.every((a) => !isPrivateIp(a.address));
  dnsCache.set(u.hostname, { ok, at: Date.now() });
  if (!ok) throw new UnsafeUrlError(`Hôte résolu vers une adresse privée : ${u.hostname}`);
  return u;
}
