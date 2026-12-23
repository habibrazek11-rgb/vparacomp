/**
 * robots.txt parser following RFC 9309 (Google semantics):
 * - group selection by most specific user-agent token, falling back to "*"
 * - "*" wildcards and "$" end anchors in paths
 * - longest matching rule wins; Allow wins ties
 */

interface Rule {
  allow: boolean;
  pattern: string;
  regex: RegExp;
}

interface Group {
  agents: string[];
  rules: Rule[];
  crawlDelay?: number;
}

export class RobotsTxt {
  private groups: Group[] = [];
  readonly sitemaps: string[] = [];

  constructor(content: string) {
    this.parse(content);
  }

  private parse(content: string) {
    let current: Group | null = null;
    let lastWasAgent = false;
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.replace(/#.*$/, "").trim();
      if (!line) continue;
      const idx = line.indexOf(":");
      if (idx === -1) continue;
      const key = line.slice(0, idx).trim().toLowerCase();
      const value = line.slice(idx + 1).trim();
      if (key === "user-agent") {
        if (!current || !lastWasAgent) {
          current = { agents: [], rules: [] };
          this.groups.push(current);
        }
        current.agents.push(value.toLowerCase());
        lastWasAgent = true;
        continue;
      }
      lastWasAgent = false;
      if (key === "sitemap") {
        if (value) this.sitemaps.push(value);
        continue;
      }
      if (!current) continue;
      if (key === "allow" || key === "disallow") {
        if (!value && key === "disallow") continue; // "Disallow:" = allow all
        current.rules.push({ allow: key === "allow", pattern: value, regex: toRegex(value) });
      } else if (key === "crawl-delay") {
        const n = Number(value);
        if (Number.isFinite(n) && n >= 0) current.crawlDelay = n;
      }
    }
  }

  private groupFor(userAgent: string): Group | null {
    const token = userAgent.toLowerCase().split(/[\/\s]/)[0];
    let best: Group | null = null;
    let bestLen = -1;
    let star: Group | null = null;
    for (const g of this.groups) {
      for (const a of g.agents) {
        if (a === "*") star = star ?? g;
        else if (token.startsWith(a) && a.length > bestLen) {
          best = g;
          bestLen = a.length;
        }
      }
    }
    return best ?? star;
  }

  isAllowed(url: string, userAgent: string): boolean {
    const group = this.groupFor(userAgent);
    if (!group) return true;
    let path: string;
    try {
      const u = new URL(url);
      path = u.pathname + u.search;
    } catch {
      return false;
    }
    if (path === "/robots.txt") return true;
    let decision: Rule | null = null;
    for (const rule of group.rules) {
      if (!rule.regex.test(path)) continue;
      if (
        !decision ||
        rule.pattern.length > decision.pattern.length ||
        (rule.pattern.length === decision.pattern.length && rule.allow)
      ) {
        decision = rule;
      }
    }
    return decision ? decision.allow : true;
  }

  crawlDelaySeconds(userAgent: string): number | undefined {
    return this.groupFor(userAgent)?.crawlDelay;
  }
}

function toRegex(pattern: string): RegExp {
  let p = pattern;
  const anchored = p.endsWith("$");
  if (anchored) p = p.slice(0, -1);
  const escaped = p
    .split("*")
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp("^" + escaped + (anchored ? "$" : ""));
}
