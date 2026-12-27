#!/usr/bin/env node
/**
 * Unterschreibt die fertigen Pakete eines Releases. Läuft im Release-Ablauf in einem eigenen Schritt, der erst nach
 * deiner Freigabe startet und als einziger den geheimen Schlüssel bekommt. Deshalb ohne ein einziges npm-Paket.
 *
 * Nutzung: node scripts/sign-packages.mjs <Version> <Ordner mit den Paketen>
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { isKeyFor, sign, verify } from "./minisign.mjs";
import { SIGNED_ENDINGS, updatePublicKey } from "./update-manifest.mjs";

const [version, folder] = process.argv.slice(2);
const { TAURI_SIGNING_PRIVATE_KEY: key, TAURI_SIGNING_PRIVATE_KEY_PASSWORD: password } = process.env;
if (!key || !password) throw new Error("Schlüssel oder Passwort fehlt. Einmal 'npm run update-key' ausführen, siehe docs/release.md.");
const publicKey = updatePublicKey();
if (!isKeyFor(key, password, publicKey)) throw new Error("Der geheime Schlüssel gehört nicht zu dem, dem installierte Versionen vertrauen");

for (const name of readdirSync(folder).filter((n) => SIGNED_ENDINGS.some((ending) => n.endsWith(ending)))) {
  const data = readFileSync(path.join(folder, name));
  const signature = sign(data, name, version, key, password);
  if (!verify(data, signature, publicKey)) throw new Error(`Die Unterschrift von ${name} lässt sich nicht prüfen`);
  writeFileSync(path.join(folder, `${name}.sig`), signature);
  console.log(`${name} unterschrieben`);
}
