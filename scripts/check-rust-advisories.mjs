// Vergleicht Cargo.lock mit der öffentlichen Schwachstellen-Datenbank osv.dev, so wie `npm audit` es für
// npm tut. Ausnahmen stehen mit Grund und Ablaufdatum in src-tauri/osv-scanner.toml.
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../src-tauri/${path}`, import.meta.url), "utf8");
const today = new Date().toISOString().slice(0, 10);

const packages = [...read("Cargo.lock").matchAll(/^name = "(.+)"\nversion = "(.+)"$/gm)].map(([, name, version]) => ({ name, version }));
const ignored = new Set(
  [...read("osv-scanner.toml").matchAll(/^id = "(.+)"\nignoreUntil = (.+)$/gm)].filter(([, , until]) => until >= today).map(([, id]) => id),
);

async function osv(path, body) {
  const response = await fetch(`https://api.osv.dev/v1/${path}`, body && { method: "POST", body: JSON.stringify(body) });
  if (!response.ok) throw new Error(`osv.dev antwortet mit ${response.status}`);
  return response.json();
}

const queries = packages.map(({ name, version }) => ({ package: { name, ecosystem: "crates.io" }, version }));
const { results } = await osv("querybatch", { queries });
if (packages.length === 0 || results.length !== packages.length) throw new Error("Cargo.lock ließ sich nicht vollständig prüfen");

const found = results.flatMap(({ vulns = [] }, i) => vulns.map(({ id }) => ({ ...packages[i], id })));
const open = [];
for (const hit of found) {
  if (ignored.has(hit.id)) continue;
  const { summary, aliases = [] } = await osv(`vulns/${hit.id}`);
  if (!aliases.some((alias) => ignored.has(alias))) open.push(`${hit.name} ${hit.version}: ${summary} (https://osv.dev/${hit.id})`);
}

if (open.length > 0) {
  console.error(`✗ ${open.length} Meldungen zu Rust-Paketen:\n${open.join("\n")}`);
  process.exit(1);
}
console.log(`✓ ${packages.length} Rust-Pakete geprüft, keine offene Schwachstelle.`);
