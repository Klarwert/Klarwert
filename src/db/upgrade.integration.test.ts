import { beforeEach, expect, it, vi } from "vitest";
import { getDb, __setTestDatabase } from "@/db/client";
import { repairDatabase, runMigrations } from "@/db/migrate";
import { MIGRATIONS } from "@/db/migrations";
import { listAssets } from "@/db/repositories/assets";
import { getCurrentBalances } from "@/db/repositories/networth";
import { createSqliteTestDatabase } from "@/test/sqliteTestDb";

const createAutoBackup = vi.hoisted(() => vi.fn(() => Promise.resolve({ copied: null })));
vi.mock("@/lib/backups", () => ({ createAutoBackup }));

/** So viele Migrationen kannte Version 0.1.2. */
const VERSION_0_1_2 = 34;
/** Letzte Migration, bevor FinTS als Weg dazukam. */
const BEFORE_FINTS = 44;
/** Stand von 0.2.4 */
const VERSION_0_2_4 = 48;

/** Was jemand in 0.1.2 angelegt haben kann, in den damaligen Spalten. */
const USER_DATA = [
  "insert into persons (id, name, role) values (900, 'Anna', 'adult')",
  "insert into assets (id, name, kind, account_type) values (900, 'Giro', 'account', 'giro'), (901, 'Depot', 'account', 'depot')",
  "insert into asset_owners (asset_id, person_id) values (900, 900), (901, 900)",
  "insert into value_history (asset_id, valued_at, value_cents, source) values (900, '2026-01-01', 100000, 'anchor')",
  "insert into contracts (id, name, current_amount_cents, interval, status) values (900, 'Strom', -5000, 'monthly', 'confirmed')",
  `insert into transactions (asset_id, booking_date, counterparty, purpose, amount_cents, source, fingerprint, category_id, categorization_source, contract_id) values
     (900, '2026-02-01', 'Arbeitgeber', 'Gehalt', 250000, 'manual', 'a', null, 'none', null)
   , (900, '2026-02-03', 'Stadtwerke', 'Abschlag', -5000, 'manual', 'b', (select min(id) from categories), 'manual', 900)
   , (900, '2026-02-04', 'Bäckerei', '', -420, 'manual', 'c', (select max(id) from categories), 'manual', null)`,
  "insert into depot_positions (asset_id, isin, name, shares_amount, purchase_price_cents) values (901, 'IE00B4L5Y983', 'MSCI World', '10.5', 8000)",
  "insert into depot_prices (isin, date_str, price_cents) values ('IE00B4L5Y983', '2026-02-04', 10000)",
  "insert into collections (id, name) values (900, 'Umzug')",
  "insert into collection_transactions (collection_id, transaction_id) select 900, id from transactions where fingerprint = 'c'",
];

const bookings = async () =>
  (await getDb()).select(
    `select t.fingerprint
          , t.booking_date
          , t.counterparty
          , t.purpose
          , t.amount_cents
          , t.categorization_source
          , t.contract_id
          , c.name as category
     from transactions t
     left join categories c on c.id = t.category_id
     order by t.fingerprint`,
  );

beforeEach(() => {
  createAutoBackup.mockClear();
  __setTestDatabase(createSqliteTestDatabase());
});

it("übernimmt alle Daten aus Version 0.1.2", async () => {
  const later = MIGRATIONS.splice(VERSION_0_1_2);
  expect(later.length).toBeGreaterThan(0);
  await runMigrations();
  const db = await getDb();
  for (const sql of USER_DATA) await db.execute(sql);
  const before = await bookings();
  expect(createAutoBackup).not.toHaveBeenCalled();

  MIGRATIONS.push(...later);
  await repairDatabase(); // wie der erste Start nach dem Update, dazu eine Integritätsprüfung

  expect(createAutoBackup).toHaveBeenCalledOnce();
  expect(await bookings()).toEqual(before);
  expect(await db.select("pragma foreign_key_check")).toEqual([]);
  expect(await db.select("select name from collections c join collection_transactions l on l.collection_id = c.id")).toEqual([{ name: "Umzug" }]);
  const balances = await getCurrentBalances(await listAssets());
  expect(balances.get(900)).toBe(100000 + 250000 - 5000 - 420);
  expect(balances.get(901)).toBe(105000);
});

it("behält Verbindungen und ihre Konten, wenn FinTS als Weg dazukommt", async () => {
  const later = MIGRATIONS.splice(BEFORE_FINTS);
  await runMigrations();
  const db = await getDb();
  await db.execute("insert into bank_connections (id, provider, name, status, config_json, last_sync_at) values (7, 'comdirect', 'comdirect', 'error', '{\"bank\":\"x\"}', '2026-12-01')");
  await db.execute("insert into bank_connection_accounts (connection_id, external_id, name, kind) values (7, 'k1', 'Giro', 'cash')");
  const connections = () => db.select("select * from bank_connections");
  const accounts = () => db.select("select * from bank_connection_accounts");
  const before = [await connections(), await accounts()];

  MIGRATIONS.push(...later);
  await repairDatabase();

  expect([await connections(), await accounts()]).toEqual(before);
  expect(await db.select("pragma foreign_key_check")).toEqual([]);
  await db.execute("insert into bank_connections (id, provider, name) values (8, 'fints', 'DKB')");
  // Die Verknüpfung zeigt weiter auf die richtige Tabelle: Mit der Verbindung verschwinden ihre Konten.
  await db.execute("delete from bank_connections where id = 7");
  expect(await accounts()).toEqual([]);
});

it("behält den Verlauf der eingelesenen Dateien und den gewählten Importordner", async () => {
  const later = MIGRATIONS.splice(VERSION_0_2_4);
  await runMigrations();
  const db = await getDb();
  // So stand es bis 0.2.4 in der Datenbank.
  await db.execute("pragma ignore_check_constraints = on");
  await db.execute("insert into assets (id, name, kind, account_type) values (900, 'Giro', 'account', 'giro')");
  await db.execute(
    `insert into import_files (id, folder, name, size, modified_ms, signature, status, reason, kind, asset_id, rows_new, rows_known, created_at) values
       (5, 'klarwert', 'a.csv', 10, 20, 's', 'imported', null, 'account', 900, 3, 4, '2026-12-01 08:00:00')
     , (9, 'downloads', 'b.csv', 11, 21, null, 'waiting', 'account', null, null, 0, 0, '2026-12-02 08:00:00')`,
  );
  await db.execute("insert or replace into settings (key, value) values ('import_watch', 'klarwert')");
  const before = await db.select<object[]>("select * from import_files order by id");

  MIGRATIONS.push(...later);
  await repairDatabase();

  expect(await db.select("select * from file_history order by id")).toEqual([{ ...before[0], folder: "own" }, before[1]]);
  expect(await db.select("select value from settings where key = 'import_watch'")).toEqual([{ value: "own" }]);
  expect(await db.select("select name from sqlite_master where name like '%import_files%'")).toEqual([]);
  expect(await db.select("pragma foreign_key_check")).toEqual([]);
});
