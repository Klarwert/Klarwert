#!/usr/bin/env node
/**
 * Einmalig: legt den Schlüssel an, mit dem Releases unterschrieben werden. Klarwert installiert nur Updates, die
 * dazu passen.
 *
 * Der geheime Teil bleibt auf diesem Rechner (~/.tauri/klarwert.key) und kommt als Geheimnis zu GitHub Actions, der
 * öffentliche Teil in `tauri.conf.json`. Geht der geheime Teil verloren, kann niemand mehr ein Update für schon
 * installierte Versionen ausliefern.
 *
 * Nutzung: npm run update-key
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const configFile = path.join(root, "src-tauri/tauri.conf.json");
const keyFile = path.join(homedir(), ".tauri/klarwert.key");

const config = JSON.parse(readFileSync(configFile, "utf8"));
if (config.plugins.updater.pubkey) {
  console.error("In tauri.conf.json steht schon ein Schlüssel. Mit einem anderen bekämen installierte Versionen keine Updates mehr.");
  process.exit(1);
}

// Vor dem Anlegen, damit nichts Halbes entsteht.
execFileSync("gh", ["auth", "status"], { stdio: "ignore" });
if (!existsSync(keyFile)) {
  execFileSync("npx", ["tauri", "signer", "generate", "--ci", "--password", "", "--write-keys", keyFile], { cwd: root, stdio: "ignore" });
}
execFileSync("gh", ["secret", "set", "TAURI_SIGNING_PRIVATE_KEY", "--repo", "Klarwert/Klarwert"], { input: readFileSync(keyFile), stdio: ["pipe", "inherit", "inherit"] });
config.plugins.updater.pubkey = readFileSync(`${keyFile}.pub`, "utf8").trim();
writeFileSync(configFile, JSON.stringify(config, null, 2) + "\n");

console.log(`Fertig. Leg eine Kopie von ${keyFile} in deinen Passwortmanager.`);
