import { beforeAll, describe, expect, it } from "vitest";
import { getDb, __setTestDatabase } from "@/db/client";
import { runMigrations } from "@/db/migrate";
import { createAsset, listAssets } from "@/db/repositories/assets";
import { getCurrentBalances } from "@/db/repositories/networth";
import { runImport, type RunImportInput } from "@/lib/import/runImport";
import { createSqliteTestDatabase } from "@/test/sqliteTestDb";

beforeAll(async () => {
  __setTestDatabase(createSqliteTestDatabase());
  await runMigrations();
});

let counter = 0;
async function newAccount(): Promise<number> {
  counter += 1;
  return createAsset({ name: `Konto ${counter}`, kind: "account", account_type: "giro", owner_ids: [] });
}

function file(assetId: number, rows: string[][], balance: number | null = null): RunImportInput {
  return {
    assetId,
    filename: "test.csv",
    profileId: null,
    headers: ["Datum", "Empfänger", "Betrag"],
    rows,
    roleToIndex: { date: 0, counterparty: 1, amount: 2 },
    dateFormat: "dd.MM.yyyy",
    decimalFormat: "de",
    mode: "upsert",
    currentBalanceInput: balance,
  };
}

async function count(assetId: number): Promise<number> {
  const db = await getDb();
  const rows = await db.select<{ n: number }[]>("select count(*) as n from transactions where asset_id = $1", [assetId]);
  return rows[0].n;
}
async function balance(assetId: number): Promise<number> {
  const asset = (await listAssets()).filter((a) => a.id === assetId);
  return (await getCurrentBalances(asset)).get(assetId) ?? 0;
}

describe("Dateiimport: Dubletten", () => {
  it("behält zwei gleiche Buchungen am selben Tag und importiert dieselbe Datei nicht doppelt", async () => {
    const id = await newAccount();
    const rows = [["02.03.2026", "Bäckerei Sommer", "-3,50"], ["02.03.2026", "Bäckerei Sommer", "-3,50"], ["03.03.2026", "Lidl", "-20,00"]];
    const first = await runImport(file(id, rows, 10_000));
    expect(first.errorMessage).toBeUndefined();
    expect(first.rowsNew).toBe(3);
    const second = await runImport(file(id, rows));
    expect(second.rowsNew).toBe(0);
    expect(second.rowsSkipped).toBe(3);
    expect(await count(id)).toBe(3);
    expect(await balance(id)).toBe(10_000);
  });

  it("überschreibt Daueraufträge mit gleicher Referenz nicht", async () => {
    const id = await newAccount();
    const withReference = (rows: string[][]) => ({
      ...file(id, rows),
      headers: ["Datum", "Empfänger", "Betrag", "Kundenreferenz"],
      roleToIndex: { date: 0, counterparty: 1, amount: 2, external_id: 3 },
    });
    const march = [["02.03.2026", "Vermieter", "-850,00", "MIETE"], ["02.03.2026", "Vermieter", "-50,00", "MIETE"]];
    expect((await runImport(withReference(march))).rowsNew).toBe(2);
    expect((await runImport(withReference([["01.04.2026", "Vermieter", "-870,00", "MIETE"], ...march]))).rowsNew).toBe(1);
    expect(await count(id)).toBe(3);

    // Verschiebt die Bank das Datum um einen Tag, bleibt es dieselbe Buchung.
    const shifted = await runImport(withReference([["02.04.2026", "Vermieter", "-870,00", "MIETE"]]));
    expect([shifted.rowsNew, shifted.rowsUpdated]).toEqual([0, 1]);
  });

  it("behält Buchungen ohne Empfänger", async () => {
    const id = await newAccount();
    const result = await runImport({
      ...file(id, [["31.03.2026", "", "-4,90", "Entgeltabschluss"], ["", "", "", "Summe"]]),
      headers: ["Datum", "Empfänger", "Betrag", "Verwendungszweck"],
      roleToIndex: { date: 0, counterparty: 1, amount: 2, purpose: 3 },
    });
    expect([result.rowsNew, result.rowsSkipped, result.rowsUnusable]).toEqual([1, 0, 1]);
  });

  it("erkennt über die Synchronisierung geladene Buchungen in der CSV-Datei wieder", async () => {
    const id = await newAccount();
    const db = await getDb();
    await db.execute(
      `insert into transactions (asset_id, booking_date, counterparty, purpose, amount_cents, source, fingerprint, sync_id)
       values ($1, '2026-03-03', 'REWE SAGT DANKE', null, -2000, 'import', 'x', 'api-1')`,
      [id],
    );
    const result = await runImport(file(id, [["02.03.2026", "Rewe Markt", "-20,00"], ["04.03.2026", "Lidl", "-20,00"]]));
    expect(result.rowsNew).toBe(1);
    expect(await count(id)).toBe(2);
  });
});

describe("Dateiimport: Kontostand", () => {
  it("bleibt gleich, wenn später eine ältere Datei dazukommt", async () => {
    const id = await newAccount();
    await runImport(file(id, [["10.03.2026", "Lidl", "-20,00"]], 50_000));
    const older = await runImport(file(id, [["10.02.2026", "Arbeitgeber", "1.000,00"], ["10.03.2026", "Lidl", "-20,00"]], 50_000));
    expect(older.balanceMismatchCents).toBeNull();
    expect(await balance(id)).toBe(50_000);
  });
});
