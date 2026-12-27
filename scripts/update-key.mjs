#!/usr/bin/env node
/**
 * Der Schlüssel, mit dem Releases unterschrieben werden. Thesarium installiert nur Updates, die dazu passen.
 *
 * Das Skript legt die Schlüsseldatei mit Passwort bei GitHub ab: in der Umgebung `release`, an die nur der Schritt zum
 * Unterschreiben kommt, und der erst nach einer Freigabe. Nur wenn du ausdrücklich eine Datei nennst, die es noch nicht
 * gibt, legt es ein neues Paar an und trägt den öffentlichen Teil in `tauri.conf.json` ein.
 *
 * Geht der geheime Teil oder das Passwort verloren, kann niemand mehr ein Update für schon installierte Versionen
 * ausliefern.
 *
 * Nutzung: npm run update-key [-- Schlüsseldatei]
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { changePassword, isKeyFor } from "./minisign.mjs";

const REPO = "Thesarium/Thesarium";
const root = path.resolve(import.meta.dirname, "..");
const configFile = path.join(root, "src-tauri/tauri.conf.json");
const withPassword = (file) => file.replace(/(\.key)?$/, "-mit-passwort.key");
const given = process.argv[2] && path.resolve(process.argv[2]);
const usual = path.join(homedir(), ".tauri/thesarium.key");
// Die Datei ohne Passwort darf weg sein, sobald es die mit Passwort gibt.
const keyFile = given || (existsSync(withPassword(usual)) ? withPassword(usual) : usual);

const stop = (message) => {
  console.error(message);
  process.exit(1);
};
const gh = (args, input) => execFileSync("gh", args, { input, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });

/** Ohne Anzeige beim Tippen */
const terminal = createInterface({ input: process.stdin, output: new Writable({ write: (_chunk, _encoding, done) => done() }), terminal: true });
const answers = terminal[Symbol.asyncIterator]();
async function askPassword(question) {
  process.stdout.write(question);
  const { value = "" } = await answers.next();
  process.stdout.write("\n");
  return value;
}
async function newPassword() {
  const password = await askPassword("Neues Passwort, mindestens 16 Zeichen (am besten aus dem Passwortmanager): ");
  if (password.length < 16) stop("Das Passwort ist zu kurz.");
  if ((await askPassword("Noch einmal: ")) !== password) stop("Die beiden Eingaben sind verschieden.");
  return password;
}

const config = JSON.parse(readFileSync(configFile, "utf8"));

if (!existsSync(keyFile)) {
  // Ein neues Paar aus Versehen: Installierte Versionen nähmen kein Update mehr an.
  if (!given) stop(`Hier liegt kein Schlüssel. Hol die Datei aus deinem Passwortmanager und leg sie dorthin: ${withPassword(usual)}`);
  const password = await newPassword();
  mkdirSync(path.dirname(keyFile), { recursive: true });
  // Tauri nimmt das Passwort nur als Argument, dort könnte es jedes Programm lesen. Deshalb kommt es erst danach dazu.
  const folder = mkdtempSync(path.join(tmpdir(), "thesarium-"));
  try {
    execFileSync("npx", ["tauri", "signer", "generate", "--ci", "--password", "", "--write-keys", path.join(folder, "neu")], { cwd: root, stdio: "ignore" });
    writeFileSync(keyFile, changePassword(readFileSync(path.join(folder, "neu"), "utf8"), "", password), { mode: 0o600 });
    config.plugins.updater.pubkey = readFileSync(path.join(folder, "neu.pub"), "utf8").trim();
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
  writeFileSync(configFile, JSON.stringify(config, null, 2) + "\n");
  console.log(`Neues Paar angelegt: ${keyFile}\nLeg Datei und Passwort in deinen Passwortmanager. Bei GitHub hinterlegst du ihn mit einem zweiten Aufruf.`);
  process.exit(0);
}

let reviewers = "0";
try {
  reviewers = gh(["api", `repos/${REPO}/environments/release`, "--jq", '[.protection_rules[] | select(.type == "required_reviewers")] | length']).trim();
} catch {
  // Die Umgebung gibt es noch nicht.
}
if (reviewers === "0") stop("Leg zuerst auf GitHub die Umgebung „release“ mit Freigabe von Hand an, siehe docs/release.md.");

const { pubkey } = config.plugins.updater;
const opens = (key, password) => {
  try {
    if (!isKeyFor(key, password, pubkey)) stop("Dieser Schlüssel gehört nicht zu dem in tauri.conf.json. Installierte Versionen würden kein Update mehr annehmen.");
    return true;
  } catch {
    return false;
  }
};

let file = keyFile;
let key = readFileSync(file, "utf8").trim();
let password;
if (opens(key, "")) {
  // Die alte Datei bleibt, bis die neue sicher liegt.
  file = withPassword(keyFile);
  if (existsSync(file)) key = readFileSync(file, "utf8").trim();
  else {
    password = await newPassword();
    key = changePassword(key, "", password);
    writeFileSync(file, key, { mode: 0o600 });
  }
}
password ??= await askPassword(`Passwort für ${file}: `);
if (!opens(key, password)) stop("Das Passwort passt nicht.");

gh(["secret", "set", "TAURI_SIGNING_PRIVATE_KEY", "--env", "release", "--repo", REPO], key);
gh(["secret", "set", "TAURI_SIGNING_PRIVATE_KEY_PASSWORD", "--env", "release", "--repo", REPO], password);
// Bisher lag er dort, wo ihn jeder Schritt lesen konnte.
if (gh(["secret", "list", "--repo", REPO]).includes("TAURI_SIGNING_PRIVATE_KEY")) gh(["secret", "delete", "TAURI_SIGNING_PRIVATE_KEY", "--repo", REPO]);

console.log(`Fertig. Leg ${file} und das Passwort in deinen Passwortmanager.`);
if (file !== keyFile) console.log(`Danach kannst du ${keyFile} löschen, sie hat kein Passwort.`);
process.exit(0);
