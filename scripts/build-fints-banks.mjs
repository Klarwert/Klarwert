// Baut src-tauri/src/fints/banks.json: welche Bank Thesarium über FinTS unter welcher Adresse erreicht.
//
//   node scripts/build-fints-banks.mjs <blz.properties> <bankenliste.csv>
//
// 1. blz.properties aus https://github.com/hbci4j/hbci4java (src/main/resources, LGPL 2.1)
// 2. die FinTS-Bankenliste der Deutschen Kreditwirtschaft, die registrierte Hersteller per E-Mail bekommen
//
// An diese Adressen geht die Banking-PIN. Übernommen wird eine Bank deshalb nur, wenn beide Listen dieselbe Adresse nennen
// und der Server unten steht. Ein neuer Server gehört erst nach einem Blick auf die Seite der Bank in diese Liste.

import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";

const TARGET = path.resolve(import.meta.dirname, "../src-tauri/src/fints/banks.json");

/** Kürzel wie in src/lib/providers/guides.ts, dazu der Server. Mit `name` heißt jede Filiale gleich. */
const SERVERS = [
  { group: "dkb", name: "DKB", url: /^https:\/\/fints\.dkb\.de\/fints$/ },
  { group: "ing", name: "ING", url: /^https:\/\/fints\.ing\.de\/fints\/$/ },
  { group: "comdirect", name: "comdirect", url: /^https:\/\/fints\.comdirect\.de\/fints$/ },
  { group: "consorsbank", name: "Consorsbank", url: /^https:\/\/brokerage-hbci\.consorsbank\.de\/hbci$/ },
  { group: "commerzbank", name: "Commerzbank", url: /^https:\/\/fints\.commerzbank\.de\/fints$/ },
  { group: "deutsche-bank", name: "Deutsche Bank", url: /^https:\/\/fints\.deutsche-bank\.de\/$/ },
  { group: "postbank", name: "Postbank", url: /^https:\/\/hbci\.postbank\.de\/banking\/hbci\.do$/ },
  { group: "norisbank", name: "norisbank", url: /^https:\/\/fints\.norisbank\.de\/$/ },
  { group: "hypovereinsbank", name: "HypoVereinsbank", url: /^https:\/\/hbci-01\.hypovereinsbank\.de\/bank\/hbci$/ },
  { group: "1822direkt", name: "1822direkt", url: /^https:\/\/fints\.1822direkt\.com\/fints\/hbci$/ },
  { group: "targobank", name: "Targobank", url: /^https:\/\/fints\.targobank\.de\/travicretail_fints30pintanbroker\/FinTs30PinTanHttpGate$/ },
  // Rechenzentrum der Sparkassen
  { group: "sparkasse", url: /^https:\/\/banking-([a-z]{2})\d\.s-fints-pt-\1\.de\/fints30$/ },
  // Rechenzentrum der Volksbanken, Raiffeisenbanken, Sparda- und PSD-Banken
  { group: "gls", name: "GLS Bank", url: /^https:\/\/fints1\.atruvia\.de\/cgi-bin\/hbciservlet$/, bank: /^GLS / },
  { group: "sparda", url: /^https:\/\/fints[12]\.atruvia\.de\/cgi-bin\/hbciservlet$/, bank: /^Sparda/ },
  { group: "psd", url: /^https:\/\/fints[12]\.atruvia\.de\/cgi-bin\/hbciservlet$/, bank: /^PSD/ },
  { group: "volksbank", url: /^https:\/\/fints[12]\.atruvia\.de\/cgi-bin\/hbciservlet$/ },
];

const [javaFile, officialFile] = process.argv.slice(2);
if (!javaFile || !officialFile) {
  console.error("Aufruf: node scripts/build-fints-banks.mjs <blz.properties> <bankenliste.csv>");
  process.exit(1);
}

/** Bankleitzahl → Adressen in der Liste der Deutschen Kreditwirtschaft. Eine Bank steht dort je Ort in einer eigenen Zeile. */
const official = new Map();
const [head, ...rows] = readFileSync(officialFile, "latin1").split(/\r?\n/).map((line) => line.split(";"));
const column = { code: head.indexOf("BLZ"), url: head.indexOf("PIN/TAN-Zugang URL") };
if (column.code < 0 || column.url < 0) throw new Error("Die Spalten der Bankenliste heißen anders als erwartet");
for (const row of rows) {
  const [code, url] = [row[column.code]?.trim(), row[column.url]?.trim()];
  if (code && url) official.set(code, (official.get(code) ?? new Set()).add(url));
}

const banks = [];
for (const line of readFileSync(javaFile, "utf8").split(/\r?\n/)) {
  const match = /^(\d{8})=(.*)$/.exec(line);
  if (!match) continue;
  const [name, , bic, , , url] = match[2].split("|").map((part) => part.trim());
  const server = SERVERS.find((s) => s.url.test(url) && (!s.bank || s.bank.test(name)));
  if (!server) continue;
  const known = official.get(match[1]);
  if (!known) continue;
  if (known.size !== 1 || !known.has(url)) {
    console.warn(`Die Listen widersprechen sich, ausgelassen: ${match[1]} ${name}`);
    continue;
  }
  banks.push({ group: server.group, code: match[1], bic, name: server.name ?? name.replace(/\s+-alt-$/, ""), url });
}
banks.sort((a, b) => a.group.localeCompare(b.group, "de") || a.code.localeCompare(b.code));

for (const { group } of SERVERS) if (!banks.some((b) => b.group === group)) throw new Error(`Für „${group}“ blieb keine Bank übrig`);
writeFileSync(TARGET, `[\n${banks.map((bank) => `  ${JSON.stringify(bank)}`).join(",\n")}\n]\n`);
console.log(`${banks.length} Banken geschrieben`);
