// Thesarium steht unter der MIT-Lizenz. Diese Prüfung schlägt an, sobald ein Paket dazukommt, dessen Lizenz dazu
// nicht passt oder das gar keine nennt.
import { readFileSync } from "node:fs";
import { rustPackages } from "./rust-packages.mjs";

const ALLOWED = new Set([
  "MIT", "MIT-0", "Apache-2.0", "Apache-2.0 WITH LLVM-exception", "ISC", "0BSD", "BSD-2-Clause", "BSD-3-Clause", "Zlib", "Unlicense", "CC0-1.0", "BSL-1.0",
  "Unicode-3.0", "CDLA-Permissive-2.0",
  // Verlangt nur, Änderungen an den Dateien des Pakets selbst offenzulegen. Thesarium ändert keine.
  "MPL-2.0",
  // Beide erlauben alles: SQLite ist gemeinfrei und nennt das „blessing“, libtomcrypt in SQLCipher steht unter WTFPL.
  "blessing", "WTFPL",
]);

/** Versteht Ausdrücke wie „(MIT OR Apache-2.0) AND Unicode-3.0“, auch in der alten Schreibweise „MIT/Apache-2.0“. */
function isAllowed(expression) {
  const tokens = expression.replace(/\s*\/\s*/g, " OR ").match(/\(|\)|\bAND\b|\bOR\b|[^()\s]+(?: WITH [^()\s]+)?/g) ?? [];
  let position = 0;
  const single = () => {
    const token = tokens[position++];
    if (token !== "(") return ALLOWED.has(token);
    const inner = any();
    if (tokens[position++] !== ")") throw new Error(`Lizenzangabe nicht lesbar: ${expression}`);
    return inner;
  };
  const all = () => {
    let result = single();
    while (tokens[position] === "AND") {
      position++;
      result = single() && result;
    }
    return result;
  };
  const any = () => {
    let result = all();
    while (tokens[position] === "OR") {
      position++;
      result = all() || result;
    }
    return result;
  };
  const result = any();
  if (position !== tokens.length) throw new Error(`Lizenzangabe nicht lesbar: ${expression}`);
  return result;
}

const lock = JSON.parse(readFileSync(new URL("../package-lock.json", import.meta.url), "utf8"));
const npm = Object.entries(lock.packages)
  .filter(([path, info]) => path !== "" && !info.dev && !info.link)
  .map(([path, info]) => ({ name: path.replace(/^.*node_modules\//, ""), version: info.version, license: info.license }));
const packages = [...npm, ...rustPackages()];

const problems = packages.filter((p) => !p.license || !isAllowed(p.license));
if (problems.length > 0) {
  console.error(`✗ Lizenz fehlt oder passt nicht zu Thesarium:\n${problems.map((p) => `${p.name} ${p.version}: ${p.license ?? "keine Angabe"}`).join("\n")}`);
  process.exit(1);
}
console.log(`✓ Lizenzen von ${packages.length} Paketen passen zu Thesarium.`);
