#!/usr/bin/env node
// Assembles the public site: home page, sandbox, docs, benchmark dashboard, and
// the validation report. Keeps a rolling benchmark history by fetching the
// previously published results from the live site when available.
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const site = join(root, "site");
mkdirSync(site, { recursive: true });

cpSync(join(root, "apps", "home", "dist"), site, { recursive: true });
cpSync(join(root, "apps", "sandbox", "dist"), join(site, "sandbox"), { recursive: true });
cpSync(join(root, "apps", "docs", ".vitepress", "dist"), join(site, "docs"), { recursive: true });
cpSync(join(root, "apps", "bench", "dist"), join(site, "bench"), { recursive: true });

// Validation report.
execFileSync("pnpm", ["--filter", "@skidpad/validate", "run", "validate"], {
  cwd: root,
  stdio: "inherit",
});
mkdirSync(join(site, "validation"), { recursive: true });
cpSync(
  join(root, "tools", "validate", "out", "results.json"),
  join(site, "validation", "results.json"),
);

// Benchmark: run, then merge with history from the live site.
execFileSync("pnpm", ["--filter", "@skidpad/bench", "run", "bench:node"], {
  cwd: root,
  stdio: "inherit",
});
const latest = JSON.parse(
  readFileSync(join(root, "apps", "bench", "results", "node-latest.json"), "utf8"),
);
const resultsDir = join(site, "bench", "results");
mkdirSync(resultsDir, { recursive: true });
let index = [];
const siteUrl = process.env.SITE_URL;
if (siteUrl) {
  // Only a 404 means there is no history yet. Any other failure stops the
  // deploy, because carrying on would replace the published history with
  // nothing (a new domain without its certificate, say).
  const get = async (path) => {
    const res = await fetch(`${siteUrl}/bench/results/${path}`);
    if (res.ok || res.status === 404) return res;
    throw new Error(`[assemble-site] ${res.url} answered ${res.status}`);
  };
  const res = await get("index.json");
  if (res.ok) {
    index = await res.json();
    for (const f of index) {
      const r = await get(f);
      if (r.ok) writeFileSync(join(resultsDir, f), await r.text());
    }
  }
}
const sha = (process.env.GITHUB_SHA ?? "local").slice(0, 10);
const name = `${latest.timestamp.replace(/[:.]/g, "-")}-${sha}.json`;
writeFileSync(join(resultsDir, name), JSON.stringify({ ...latest, commit: sha }, null, 2));
index = [name, ...index.filter((f) => f !== name)].slice(0, 200);
writeFileSync(join(resultsDir, "index.json"), JSON.stringify(index, null, 2));

console.log(`[assemble-site] site assembled in ${site}`);
