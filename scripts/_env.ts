import { config } from "dotenv";

// Load the same files Next.js uses, most specific first. Never overrides real env vars.
config({ path: [".env.local", ".env"], quiet: true });

export function parseArgs(argv = process.argv.slice(2)) {
  const args: Record<string, string | boolean> = {};
  const positional: string[] = [];
  for (const a of argv) {
    if (a.startsWith("--")) {
      const [k, ...rest] = a.slice(2).split("=");
      args[k] = rest.length ? rest.join("=") : true;
    } else positional.push(a);
  }
  return { args, positional };
}
