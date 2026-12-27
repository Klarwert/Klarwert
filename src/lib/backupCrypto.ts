import { z } from "zod";
import { ValidationError } from "@/lib/errors";

/**
 * Verschlüsselte Backups: AES-256-GCM, der Schlüssel entsteht mit PBKDF2 aus dem Passwort. Beides bringt
 * die Webansicht mit. GCM erkennt auch jede nachträgliche Änderung an der Datei.
 */
const FORMAT_SUFFIX = "-backup-encrypted";
const FORMAT = `thesarium${FORMAT_SUFFIX}`;
const ITERATIONS = 600_000;
/** Eine manipulierte Datei soll die App nicht minutenlang rechnen lassen. */
const MAX_ITERATIONS = 5_000_000;

const EncryptedSchema = z.object({
  // Der vordere Teil war früher ein anderer.
  format: z.string().endsWith(FORMAT_SUFFIX),
  version: z.literal(1),
  iterations: z.number().int().min(100_000).max(MAX_ITERATIONS),
  salt: z.string().max(64),
  iv: z.string().max(64),
  data: z.string(),
});

const WRONG = "Das Passwort stimmt nicht, oder die Datei ist beschädigt.";

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  // In Stücken, weil eine Funktion nur begrenzt viele Argumente verträgt.
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

async function deriveKey(password: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<CryptoKey> {
  // Umlaute lassen sich auf zwei Arten speichern. Vereinheitlicht passt das Passwort auf jedem Gerät.
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(password.normalize("NFC")), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, material, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

export async function encryptBackup(json: string, password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(password, salt, ITERATIONS);
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(json));
  return JSON.stringify({ format: FORMAT, version: 1, iterations: ITERATIONS, salt: toBase64(salt), iv: toBase64(iv), data: toBase64(new Uint8Array(data)) });
}

/** Steht ganz am Anfang der Datei, deshalb muss dafür nicht alles gelesen werden. */
export const isEncryptedBackup = (text: string): boolean => text.slice(0, 200).includes(FORMAT_SUFFIX);

export async function decryptBackup(text: string, password: string): Promise<string> {
  try {
    const { salt, iv, iterations, data } = EncryptedSchema.parse(JSON.parse(text));
    const key = await deriveKey(password, fromBase64(salt), iterations);
    return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64(iv) }, key, fromBase64(data)));
  } catch (e) {
    throw new ValidationError(WRONG, e instanceof Error ? e.name : undefined);
  }
}
