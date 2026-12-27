/**
 * Unterschreibt Update-Pakete im Format von minisign, wie es das Update-Modul von Tauri erwartet.
 *
 * Bewusst nur mit den Bordmitteln von Node: Der Schritt im Release-Ablauf, der den geheimen Schlüssel sieht, soll
 * keinen fremden Code ausführen. `src/test/minisign.test.ts` vergleicht das Ergebnis mit dem von `tauri signer`.
 */
import { createHash, createPrivateKey, createPublicKey, randomBytes, scryptSync, sign as signBytes, verify as verifyBytes } from "node:crypto";

/** Aufbau eines geheimen Schlüssels: Verfahren, Salz, zwei Grenzen für scrypt, dann verschlüsselt Nummer, Schlüssel und Prüfsumme. */
const HEADER = 6;
const SALT = 32;
const SECRET_START = HEADER + SALT + 16;
const SECRET_LENGTH = 8 + 64 + 32;

const lines = (encoded) => Buffer.from(encoded.trim(), "base64").toString("utf8").split("\n");
const encodeFile = (...rows) => Buffer.from(`${rows.join("\n")}\n`).toString("base64");

function readBox(encodedKey) {
  const [comment, content] = lines(encodedKey);
  const box = Buffer.from(content ?? "", "base64");
  if (box.length !== SECRET_START + SECRET_LENGTH || box.toString("latin1", 0, HEADER) !== "EdScB2") throw new Error("Das ist kein geheimer Schlüssel für Updates");
  return { comment, box };
}

/** Der Zufallsstrom, mit dem der Schlüssel überdeckt ist. Er hängt an Passwort, Salz und den Grenzen in der Datei. */
function mask(box, password) {
  const operations = Number(box.readBigUInt64LE(HEADER + SALT));
  const memory = Number(box.readBigUInt64LE(HEADER + SALT + 8));
  // Dieselbe Ableitung wie in libsodium (pickparams).
  const r = 8;
  const budget = Math.max(32768, operations);
  const wide = budget >= memory / 32;
  const maxN = wide ? memory / (r * 128) : budget / (r * 4);
  let logN = 1;
  while (logN < 63 && 2 ** logN <= maxN / 2) logN += 1;
  const p = wide ? Math.floor(Math.min(0x3fffffff, budget / 4 / 2 ** logN) / r) : 1;
  return scryptSync(password, box.subarray(HEADER, HEADER + SALT), SECRET_LENGTH, { N: 2 ** logN, r, p, maxmem: 2 ** 31 - 1 });
}

const xor = (a, b) => Buffer.from(a.map((byte, i) => byte ^ b[i]));

/** Öffnet einen geheimen Schlüssel. Die zweite Hälfte ist der öffentliche Teil, daran fällt ein falsches Passwort auf. */
function openKey(encodedKey, password) {
  const { box } = readBox(encodedKey);
  const secret = xor(box.subarray(SECRET_START), mask(box, password));
  const privateKey = createPrivateKey({ key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), secret.subarray(8, 40)]), format: "der", type: "pkcs8" });
  const publicKey = createPublicKey(privateKey).export({ format: "der", type: "spki" }).subarray(-32);
  if (!publicKey.equals(secret.subarray(40, 72))) throw new Error("Das Passwort passt nicht zum Schlüssel");
  return { id: secret.subarray(0, 8), privateKey, publicKey };
}

/** Der öffentliche Teil, wie er in `tauri.conf.json` steht: Nummer und Schlüssel. */
function readPublicKey(encoded) {
  const content = Buffer.from(lines(encoded)[1] ?? "", "base64");
  if (content.length !== 42) throw new Error("Das ist kein öffentlicher Schlüssel für Updates");
  return { id: content.subarray(2, 10), key: createPublicKey({ key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), content.subarray(10)]), format: "der", type: "spki" }) };
}

const digest = (data) => createHash("blake2b512").update(data).digest();

/** @returns {string} Inhalt der .sig-Datei. Die Version steht im unterschriebenen Teil, ältere Pakete lehnt Thesarium damit ab. */
export function sign(data, name, version, encodedKey, password, time = new Date()) {
  const { id, privateKey } = openKey(encodedKey, password);
  const signature = signBytes(null, digest(data), privateKey);
  const note = `timestamp:${Math.floor(time.getTime() / 1000)}\tfile:${name}\tversion:${version}`;
  const noteSignature = signBytes(null, Buffer.concat([signature, Buffer.from(note)]), privateKey);
  return encodeFile("untrusted comment: signature from tauri secret key", Buffer.concat([Buffer.from("ED"), id, signature]).toString("base64"), `trusted comment: ${note}`, noteSignature.toString("base64"));
}

/** Prüft eine Unterschrift so, wie es jedes installierte Thesarium tut. */
export function verify(data, encodedSignature, encodedPublicKey) {
  const [, content, comment, noteSignature] = lines(encodedSignature);
  const box = Buffer.from(content ?? "", "base64");
  const { id, key } = readPublicKey(encodedPublicKey);
  if (box.length !== 74 || box.toString("latin1", 0, 2) !== "ED" || !box.subarray(2, 10).equals(id)) return false;
  const signature = box.subarray(10);
  const note = Buffer.from((comment ?? "").replace(/^trusted comment: /, ""));
  return verifyBytes(null, digest(data), key, signature) && verifyBytes(null, Buffer.concat([signature, note]), key, Buffer.from(noteSignature ?? "", "base64"));
}

/** Derselbe Schlüssel unter einem neuen Passwort. Der öffentliche Teil bleibt gleich, installierte Versionen merken nichts. */
export function changePassword(encodedKey, oldPassword, newPassword) {
  openKey(encodedKey, oldPassword);
  const { comment, box } = readBox(encodedKey);
  const secret = xor(box.subarray(SECRET_START), mask(box, oldPassword));
  const renewed = Buffer.from(box);
  randomBytes(SALT).copy(renewed, HEADER);
  xor(secret, mask(renewed, newPassword)).copy(renewed, SECRET_START);
  return Buffer.from(`${comment}\n${renewed.toString("base64")}\n`).toString("base64");
}

/** Gehört der geheime Schlüssel zu diesem öffentlichen? */
export const isKeyFor = (encodedKey, password, encodedPublicKey) => openKey(encodedKey, password).id.equals(readPublicKey(encodedPublicKey).id);
