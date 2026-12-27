#!/usr/bin/env node
// Schreibt die Händlerliste der App (src/db/seedMerchants.ts) in das Repository Thesarium-Community-Rules.
// Aufruf: node scripts/export-merchants.mjs [Ordner, sonst ../Thesarium-Community-Rules]
//
// Die allgemeinen Suchmuster („Restaurant“, „Hotel“) bleiben in der App: Bis 0.2.2 bekämen sie aus der
// Community-Datei denselben Rang wie echte Händler. Händler und Schreibweisen, die nur dort stehen,
// bleiben. Name und Kategorie kommen aus der App: Eine Korrektur aus einem Beitrag gehört auch in ihre Liste.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const target = path.resolve(process.argv[2] ?? path.join(root, "../Thesarium-Community-Rules"));
if (!existsSync(path.join(target, "merchants"))) {
  console.error(`Kein Ordner „merchants“ in ${target}.`);
  process.exit(1);
}

const vite = await createServer({ root, server: { middlewareMode: true, ws: false }, appType: "custom", logLevel: "error" });
let written = 0;
let unchanged = 0;
try {
  const { defaultMerchants, MERCHANT_LIST_VERSION } = await vite.ssrLoadModule("/src/db/seedMerchants.ts");
  for (const merchant of defaultMerchants()) {
    const names = merchant.aliases.filter((alias) => alias.type !== "regex");
    if (names.length === 0) continue;
    const entry = {
      canonical_name: merchant.canonical,
      display_name: merchant.display,
      default_category_template_key: merchant.categoryKey,
      status: "active",
    };
    const file = path.join(target, "merchants", `${merchant.canonical}.json`);
    const before = existsSync(file) ? readFileSync(file, "utf8") : "";
    const wanted = names.map(({ type, value }) => ({ type, value: value.toLowerCase() }));
    const known = before ? JSON.parse(before).aliases : [];
    const extra = known.filter((k) => !wanted.some((w) => w.type === k.type && w.value === k.value && (k.field ?? "counterparty") === "counterparty"));
    const aliases = [...wanted, ...extra].map((alias) => `    ${JSON.stringify(alias).replace(/^\{/, "{ ").replace(/\}$/, " }").replace(/":"/g, '": "').replace(/","/g, '", "')}`);
    const text = `${JSON.stringify(entry, null, 2).slice(0, -2)},\n  "aliases": [\n${aliases.join(",\n")}\n  ]\n}\n`;
    if (before === text) unchanged += 1;
    else {
      writeFileSync(file, text);
      written += 1;
    }
  }
  // Daran erkennt die App, ob diese Kopie älter ist als ihre eigene Liste.
  writeFileSync(path.join(target, "app-list.json"), `${JSON.stringify({ version: Number(MERCHANT_LIST_VERSION) }, null, 2)}\n`);
  console.log(`${written} Händler geschrieben, ${unchanged} waren schon aktuell (Stand ${MERCHANT_LIST_VERSION}).`);
} finally {
  await vite.close();
}
