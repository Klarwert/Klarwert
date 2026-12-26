import { beforeEach, describe, expect, it, vi } from "vitest";
import { __setTestDatabase, getDb } from "@/db/client";
import { resetDatabase } from "@/db/migrate";
import { createAsset } from "@/db/repositories/assets";
import { listImportFiles } from "@/db/repositories/importFiles";
import { setSetting } from "@/db/repositories/settings";
import { importAndRecord } from "@/lib/import/autoImport";
import { isValidIban } from "@/lib/ownIban";
import { scanImportFolder } from "@/lib/import/importFolder";
import { createSqliteTestDatabase } from "@/test/sqliteTestDb";

/** Der Ordner auf der Festplatte, im Test eine Liste. */
const disk = vi.hoisted(() => ({ files: [] as { name: string; text: string; modified: number }[], opened: [] as string[] }));
vi.mock("@tauri-apps/api/path", () => ({
  documentDir: () => Promise.resolve("/docs"),
  downloadDir: () => Promise.resolve("/downloads"),
  join: (...parts: string[]) => Promise.resolve(parts.join("/")),
}));
vi.mock("@tauri-apps/plugin-fs", () => {
  const find = (path: string) => disk.files.find((f) => path.endsWith(`/${f.name}`))!;
  return {
    exists: () => Promise.resolve(true),
    mkdir: () => Promise.resolve(),
    readDir: () => Promise.resolve(disk.files.map((f) => ({ name: f.name, isFile: true }))),
    stat: (path: string) => Promise.resolve({ size: find(path).text.length, mtime: new Date(find(path).modified) }),
    readFile: (path: string) => {
      disk.opened.push(find(path).name);
      return Promise.resolve(new TextEncoder().encode(find(path).text));
    },
  };
});

const IBAN = "DE89370400440532013000";
const HEADER = "Buchungstag;Empfänger;Verwendungszweck;Betrag";
const statement = (rows: string[], preamble: string[] = []) => [...preamble, HEADER, ...rows].join("\n");
const MARCH = ["02.03.2026;REWE;Einkauf;-12,50", "05.03.2026;Stadtwerke;Abschlag;-80,00", "28.03.2026;Arbeitgeber;Gehalt;2.500,00"];
const APRIL = ["28.03.2026;Arbeitgeber;Gehalt;2.500,00", "02.04.2026;ALDI;Einkauf;-22,10"];
const giro = (name: string, iban?: string) => createAsset({ name, kind: "account", account_type: "giro", iban, owner_ids: [] });

let counter = 0;
const run = (text: string, name = "umsaetze.csv") => {
  counter += 1;
  return importAndRecord(new File([text], name), { folder: "klarwert", name, size: text.length, modifiedMs: counter });
};
const count = async (assetId: number) => (await (await getDb()).select<{ n: number }[]>("select count(*) as n from transactions where asset_id = $1", [assetId]))[0].n;

beforeEach(async () => {
  __setTestDatabase(createSqliteTestDatabase());
  await resetDatabase();
  disk.files = [];
  disk.opened = [];
});

describe("Datei ohne Rückfrage einlesen", () => {
  it("findet das Konto über die IBAN im Kopf oder im Dateinamen", async () => {
    await giro("Anderes", "DE02120300000000202051");
    const id = await giro("Alltag", IBAN);
    expect(await run(statement(MARCH, [`Girokonto;DE89 3704 0044 0532 0130 00`]))).toMatchObject({ status: "imported", assetId: id, rowsNew: 3 });
    expect(await run(statement(APRIL), `10-04-2026_Umsatzliste_${IBAN}.csv`)).toMatchObject({ status: "imported", assetId: id, rowsNew: 1, rowsKnown: 1 });
    expect(await count(id)).toBe(4);
  });

  it("findet es ohne IBAN über bekannte Buchungen, sonst über frühere Dateien gleicher Bauart", async () => {
    const [first, second] = [await giro("Eins"), await giro("Zwei", IBAN)];
    await run(statement(MARCH, [`Konto;${IBAN}`]));
    expect(await run(statement([...MARCH, "01.04.2026;ALDI;Einkauf;-9,99"]))).toMatchObject({ assetId: second, rowsNew: 1, rowsKnown: 3 });
    expect(await run(statement(["01.06.2026;Kino;Karten;-24,00"]))).toMatchObject({ assetId: second, rowsNew: 1 });
    expect(await count(first)).toBe(0);
  });

  it("fragt nach, statt zu raten", async () => {
    await giro("Eins");
    await giro("Zwei", "DE02120300000000202051");
    expect(await run(statement(MARCH))).toMatchObject({ status: "waiting", reason: "account" });
    expect(await run("Spalte A;Spalte B\nx;y\nz;w")).toMatchObject({ status: "waiting", reason: "columns" });
    // Eine fremde IBAN schließt Konten mit eigener IBAN aus.
    expect(await run(statement(MARCH, [`Konto;${IBAN}`]))).toMatchObject({ status: "waiting", reason: "account" });
  });

  it("erklärt, was nicht geht", async () => {
    expect(await run("%PDF", "auszug.pdf")).toMatchObject({ status: "failed", reason: "pdf" });
    expect(await run("", "leer.csv")).toMatchObject({ status: "failed", reason: "empty" });
    expect((await listImportFiles(10)).map((f) => f.reason).sort()).toEqual(["empty", "pdf"]);
  });

  it("prüft die Prüfziffer einer IBAN", () => {
    expect(isValidIban(IBAN)).toBe(true);
    expect(isValidIban("DE89370400440532013001")).toBe(false);
  });
});

describe("Importordner", () => {
  const NOW = Date.UTC(2026, 3, 10);
  const add = (name: string, text: string, ageDays: number) => disk.files.push({ name, text, modified: NOW - ageDays * 86_400_000 });

  it("liest jede Datei genau einmal und öffnet unter Downloads nur frische Tabellen", async () => {
    const id = await giro("Alltag", IBAN);
    add("rechnung.pdf", "%PDF", 1);
    add("foto.jpg", "x", 1);
    add("alt.csv", statement(MARCH, [IBAN]), 200);
    add("neu.csv", statement(MARCH, [IBAN]), 1);
    expect(await scanImportFolder(NOW)).toEqual({ imported: [], waiting: 0 });
    expect(disk.opened).toEqual([]);

    await setSetting("import_watch", "downloads");
    expect((await scanImportFolder(NOW)).imported).toMatchObject([{ name: "neu.csv", assetId: id, rowsNew: 3 }]);
    expect(await scanImportFolder(NOW)).toEqual({ imported: [], waiting: 0 });
    expect(disk.opened).toEqual(["neu.csv"]);
  });

  it("wartet, bis eine Datei fertig geschrieben ist, und nimmt eine geänderte erneut", async () => {
    await giro("Alltag", IBAN);
    await setSetting("import_watch", "klarwert");
    add("umsaetze.csv", statement(MARCH, [IBAN]), 0);
    expect((await scanImportFolder(NOW + 1000)).imported).toHaveLength(0);
    expect((await scanImportFolder(NOW + 10_000)).imported).toHaveLength(1);
    disk.files[0] = { name: "umsaetze.csv", text: statement([...MARCH, ...APRIL.slice(1)], [IBAN]), modified: NOW + 60_000 };
    expect((await scanImportFolder(NOW + 120_000)).imported).toMatchObject([{ rowsNew: 1, rowsKnown: 3 }]);
  });
});
