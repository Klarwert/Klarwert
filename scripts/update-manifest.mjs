#!/usr/bin/env node
/**
 * Schreibt `latest.json`. Darin sieht jedes Thesarium nach, ob es eine neue Version gibt, wo sie liegt und welche
 * Unterschrift sie haben muss. Läuft im Release-Ablauf nach dem Unterschreiben und bricht ab, wenn ein System fehlt
 * oder der Schlüssel nicht zu dem in der App passt.
 *
 * Nutzung: node scripts/update-manifest.mjs <Version> <Ordner mit den .sig-Dateien>
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const DOWNLOADS = "https://github.com/Thesarium/Thesarium/releases/download";

/** Ende des Dateinamens und die Systeme, für die das Paket gilt */
const PACKAGES = [
  [".app.tar.gz", ["darwin-aarch64", "darwin-x86_64"]],
  ["-setup.exe", ["windows-x86_64"]],
  [".AppImage", ["linux-x86_64-appimage"]],
  [".deb", ["linux-x86_64-deb"]],
  [".rpm", ["linux-x86_64-rpm"]],
];

export const SIGNED_ENDINGS = PACKAGES.map(([ending]) => ending);

/**
 * Der öffentliche Schlüssel, dem installierte Versionen vertrauen: der aus der App. Nur beim Wechsel auf einen neuen
 * Schlüssel nennt `UPDATE_PUBLIC_KEY` für ein Release noch den alten, siehe docs/release.md.
 */
export const updatePublicKey = () =>
  process.env.UPDATE_PUBLIC_KEY || JSON.parse(readFileSync(new URL("../src-tauri/tauri.conf.json", import.meta.url), "utf8")).plugins.updater.pubkey;

/** Schlüssel und Unterschriften nennen in der zweiten Zeile, zu welchem Paar sie gehören: acht Zeichen nach der Art. */
const keyId = (encoded) => Buffer.from(Buffer.from(encoded, "base64").toString("utf8").split("\n")[1] ?? "", "base64").toString("hex", 2, 10);

/**
 * @param {{ name: string, signature: string }[]} signatures
 * @param {string} publicKey Der öffentliche Schlüssel, dem installierte Versionen vertrauen
 */
export function manifest(version, signatures, publicKey, date = new Date()) {
  const platforms = {};
  for (const [ending, systems] of PACKAGES) {
    const found = signatures.filter(({ name }) => name.endsWith(`${ending}.sig`));
    if (found.length !== 1) throw new Error(`Genau ein unterschriebenes Paket *${ending} erwartet, gefunden: ${found.length}`);
    const [{ name, signature }] = found;
    const signedVersion = /version:(\S+)/.exec(Buffer.from(signature, "base64").toString("utf8"))?.[1];
    if (signedVersion !== version) throw new Error(`${name} ist für Version ${signedVersion} unterschrieben, nicht für ${version}`);
    // Sonst lehnte jedes installierte Thesarium das Update ab.
    if (!keyId(publicKey) || keyId(signature) !== keyId(publicKey)) throw new Error(`${name} ist mit einem anderen Schlüssel unterschrieben als dem in tauri.conf.json`);
    const url = `${DOWNLOADS}/v${version}/${encodeURIComponent(name.slice(0, -".sig".length))}`;
    for (const system of systems) platforms[system] = { signature: signature.trim(), url };
  }
  return { version, pub_date: date.toISOString(), platforms };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [version, folder] = process.argv.slice(2);
  const names = readdirSync(folder).filter((name) => name.endsWith(".sig"));
  const signatures = names.map((name) => ({ name, signature: readFileSync(path.join(folder, name), "utf8") }));
  writeFileSync(path.join(folder, "latest.json"), JSON.stringify(manifest(version, signatures, updatePublicKey()), null, 2) + "\n");
  console.log(`latest.json für ${version} geschrieben`);
}
