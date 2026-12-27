import { describe, expect, it } from "vitest";
import { decryptBackup, encryptBackup, isEncryptedBackup } from "@/lib/backupCrypto";

const json = JSON.stringify({ version: 2, text: "Größe 5 €", filler: "x".repeat(100_000) });

describe("verschlüsselte Backups", () => {
  it("lassen sich nur mit dem richtigen Passwort öffnen", async () => {
    const file = await encryptBackup(json, "Käse-und-Brot");
    expect(isEncryptedBackup(file)).toBe(true);
    expect(isEncryptedBackup(json)).toBe(false);
    expect(file).not.toContain("Größe");
    expect(await decryptBackup(file, "Käse-und-Brot".normalize("NFD"))).toBe(json);
    await expect(decryptBackup(file, "falsch")).rejects.toThrow("Passwort");
  });

  it("aus der Zeit vor dem neuen Namen gehen weiter auf", async () => {
    const old = (await encryptBackup(json, "passwort1")).replace("thesarium-backup-encrypted", "klarwert-backup-encrypted");
    expect(old).toContain("klarwert");
    expect(isEncryptedBackup(old)).toBe(true);
    expect(await decryptBackup(old, "passwort1")).toBe(json);
  });

  it("fallen auf, wenn jemand die Datei verändert", async () => {
    const file = JSON.parse(await encryptBackup(json, "passwort1")) as { data: string; iterations: number };
    const swapped = file.data[50] === "A" ? "B" : "A";
    await expect(decryptBackup(JSON.stringify({ ...file, data: file.data.slice(0, 50) + swapped + file.data.slice(51) }), "passwort1")).rejects.toThrow("beschädigt");
    await expect(decryptBackup(JSON.stringify({ ...file, iterations: 10 ** 12 }), "passwort1")).rejects.toThrow("beschädigt");
    await expect(decryptBackup("kaputt", "passwort1")).rejects.toThrow("beschädigt");
  });

  it("sehen jedes Mal anders aus", async () => {
    expect(await encryptBackup("{}", "passwort1")).not.toBe(await encryptBackup("{}", "passwort1"));
  });
});
