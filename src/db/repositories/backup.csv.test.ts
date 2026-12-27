import { beforeEach, describe, expect, it, vi } from "vitest";
import { __setTestDatabase, getDb } from "@/db/client";
import { resetDatabase } from "@/db/migrate";
import { createAsset } from "@/db/repositories/assets";
import { exportCsvBackup } from "@/db/repositories/backup";
import { createSqliteTestDatabase } from "@/test/sqliteTestDb";

interface Disk {
  chosen: string | null;
  folders: string[];
  files: Map<string, string>;
}
const disk = vi.hoisted((): Disk => ({ chosen: "/Stick", folders: [], files: new Map() }));
vi.mock("@tauri-apps/api/path", () => ({ join: (...parts: string[]) => Promise.resolve(parts.join("/")) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: () => Promise.resolve(disk.chosen) }));
vi.mock("@tauri-apps/plugin-fs", () => ({
  mkdir: (path: string) => Promise.resolve(void disk.folders.push(path)),
  writeTextFile: (path: string, text: string) => Promise.resolve(void disk.files.set(path, text)),
}));

describe("Export als Tabellen", () => {
  beforeEach(async () => {
    Object.assign(disk, { chosen: "/Stick", folders: [], files: new Map() });
    __setTestDatabase(createSqliteTestDatabase());
    await resetDatabase();
  });

  it("schreibt in den gewählten Ordner und entschärft Formeln, Beträge bleiben Zahlen", async () => {
    const asset = await createAsset({ name: "=1+1", kind: "account", account_type: "giro", owner_ids: [] });
    await (await getDb()).execute(
      "insert into transactions (asset_id, booking_date, amount_cents, counterparty, purpose, fingerprint, source) values ($1, '2026-12-01', -1250, '@SUM(A1)', $2, 'f1', 'manual')",
      [asset, '=HYPERLINK("https://example.org","Klick")'],
    );
    const folder = await exportCsvBackup();
    expect(folder).toMatch(/^\/Stick\/Thesarium-Tabellen-/);
    expect(disk.folders).toEqual([folder]);

    expect(disk.files.get(`${folder}/assets.csv`)).toContain(",'=1+1,");
    const transactions = disk.files.get(`${folder}/transactions.csv`)!;
    expect(transactions).toContain(",'@SUM(A1),");
    expect(transactions).toContain(`"'=HYPERLINK(""https://example.org"",""Klick"")"`);
    expect(transactions).toContain(",-1250,");
    for (const table of ["assets", "transactions"]) expect(disk.files.get(`${folder}/${table}.csv`)).not.toMatch(/(^|[,"\n])[=@]/);
  });

  it("schreibt nichts, wenn man den Dialog abbricht", async () => {
    disk.chosen = null;
    expect(await exportCsvBackup()).toBeNull();
    expect([disk.folders.length, disk.files.size]).toEqual([0, 0]);
  });
});
