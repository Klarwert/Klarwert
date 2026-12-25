import type Database from "@tauri-apps/plugin-sql";
import { getDb, runInTransaction } from "@/db/client";
import type { BankConnection, BankConnectionAccount, BankConnectionStatus, SyncProviderId } from "@/db/types";

export interface BankConnectionWithAccounts extends BankConnection {
  accounts: BankConnectionAccount[];
}

export async function listBankConnections(): Promise<BankConnectionWithAccounts[]> {
  const db = await getDb();
  const connections = await db.select<BankConnection[]>(
    "select * from bank_connections where is_deleted = 0 order by name asc, id asc",
  );
  const accounts = await db.select<BankConnectionAccount[]>("select * from bank_connection_accounts order by id asc");
  return connections.map((c) => ({ ...c, accounts: accounts.filter((a) => a.connection_id === c.id) }));
}

export async function getBankConnection(id: number): Promise<BankConnectionWithAccounts | null> {
  return (await listBankConnections()).find((c) => c.id === id) ?? null;
}

export async function createBankConnection(input: {
  provider: SyncProviderId;
  name: string;
  config: Record<string, unknown>;
  validUntil: string | null;
}): Promise<number> {
  const db = await getDb();
  const result = await db.execute(
    "insert into bank_connections (provider, name, config_json, valid_until) values ($1, $2, $3, $4)",
    [input.provider, input.name, JSON.stringify(input.config), input.validUntil],
  );
  return result.lastInsertId as number;
}

export async function setBankConnectionStatus(id: number, status: BankConnectionStatus, lastError: string | null): Promise<void> {
  const db = await getDb();
  await db.execute("update bank_connections set status = $1, last_error = $2 where id = $3", [status, lastError, id]);
}

export async function markBankConnectionSynced(id: number, at: string): Promise<void> {
  const db = await getDb();
  await db.execute(
    "update bank_connections set status = 'active', last_error = null, last_sync_at = $1 where id = $2",
    [at, id],
  );
}

/** Nach einer erneuten Anmeldung: neue Gültigkeit, Status wieder in Ordnung. */
export async function renewBankConnection(id: number, validUntil: string | null): Promise<void> {
  const db = await getDb();
  await db.execute(
    "update bank_connections set status = 'active', last_error = null, valid_until = $1 where id = $2",
    [validUntil, id],
  );
}

export interface ConnectionAccountInput {
  external_id: string;
  name: string;
  iban: string | null;
  kind: "cash" | "depot";
  currency: string;
  /** null = Konto nicht synchronisieren */
  asset_id: number | null;
}

export async function saveConnectionAccounts(
  connectionId: number,
  accounts: ConnectionAccountInput[],
  outer?: Database,
): Promise<void> {
  await runInTransaction(async (db) => {
    for (const a of accounts) {
      await db.execute(
        `insert into bank_connection_accounts (connection_id, external_id, name, iban, kind, currency, asset_id)
         values ($1, $2, $3, $4, $5, $6, $7)
         on conflict (connection_id, external_id) do update set
           name = excluded.name, iban = excluded.iban, currency = excluded.currency, asset_id = excluded.asset_id`,
        [connectionId, a.external_id, a.name, a.iban, a.kind, a.currency, a.asset_id],
      );
    }
  }, outer);
}

export async function markConnectionAccountSynced(id: number, at: string): Promise<void> {
  const db = await getDb();
  await db.execute("update bank_connection_accounts set last_synced_at = $1 where id = $2", [at, id]);
}

/** Trennt die Verbindung. Konten und Buchungen bleiben erhalten. */
export async function deleteBankConnection(id: number): Promise<void> {
  await runInTransaction(async (db) => {
    await db.execute("delete from bank_connection_accounts where connection_id = $1", [id]);
    await db.execute("update bank_connections set is_deleted = 1 where id = $1", [id]);
  });
}

/** Konten, die über eine Verbindung aktuell gehalten werden: Konto-ID -> Verbindung. */
export async function getSyncedAssets(): Promise<Map<number, BankConnection>> {
  const connections = await listBankConnections();
  const map = new Map<number, BankConnection>();
  for (const connection of connections) {
    for (const account of connection.accounts) {
      if (account.asset_id !== null) map.set(account.asset_id, connection);
    }
  }
  return map;
}
