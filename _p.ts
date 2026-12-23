import "./scripts/_env";
import { writeFileSync } from "node:fs";
import { env } from "./lib/env";
import { Session } from "./lib/suppliers/santeaccess";
(async () => {
  const e = env();
  const s = new Session(e.SCRAPER_USER_AGENT, 120_000);
  await s.request("/login/");
  await s.request("/login/", { method: "POST", form: { c: "", login: e.SANTEACCESS_LOGIN!, password: e.SANTEACCESS_PASSWORD! } });
  const page = await s.request("/recherche/?inputSearchProduct=topialyse");
  writeFileSync(process.argv[2] + "/sa-search.html", page.body);
  const links = [...new Set([...page.body.matchAll(/href="([^"]+)"/g)].map((m) => m[1]))];
  console.log(links.filter((l) => !/\.(css|js)/.test(l)).slice(0, 60).join("\n"));
  await s.request("/login/").catch(() => undefined);
})();
