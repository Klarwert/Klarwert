import {
  getBankConnection,
  listBankConnections,
  markBankConnectionSynced,
  markConnectionAccountSynced,
  setBankConnectionStatus,
  type BankConnectionWithAccounts,
} from "@/db/repositories/bankConnections";
import { getDb } from "@/db/client";
import { getSetting, setSetting } from "@/db/repositories/settings";
import { refreshPrices, resumePrices } from "@/lib/quotes";
import { applyCashSync } from "./applyCashSync";
import { applyDepotSync } from "./applyDepotSync";
import { ComdirectClient } from "./providers/comdirect";
import { EnableBankingClient } from "./providers/enableBanking";
import { FintsClient, type ChoiceHandler } from "./providers/fints";
import { fetchScalable } from "./providers/scalable";
import { HOURS_BETWEEN, isDue, type SyncSchedule } from "./schedule";
import { needsPin, SyncError, toSyncError, type BankClient, type SyncAccountData, type TanHandler } from "./types";
import { getVaultOverview } from "./vault";

export interface SyncResult {
  connectionId: number;
  name: string;
  transactionsNew: number;
  depotTransactionsNew: number;
  /** Konten, deren Stand an die Bank angeglichen wurde */
  corrections: { assetId: number; cents: number }[];
  error: SyncError | null;
}

/**
 * Für comdirect und FinTS: PIN und TAN gibt der Nutzer bei jedem Abruf selbst ein. Beim Einrichten ist er
 * schon angemeldet, dann wird dieser Zugang weiterverwendet und keine zweite TAN fällig.
 */
export type InteractiveLogin = { pin: string; onTan: TanHandler; onChoice: ChoiceHandler } | { client: BankClient };

interface LinkedAccount {
  id: number;
  externalId: string;
  kind: "cash" | "depot";
  assetId: number;
  since: string | null;
}

/** Konten, die der Nutzer in Thesarium gelöscht hat, werden nicht mehr abgerufen. */
async function linkedAccounts(connection: BankConnectionWithAccounts): Promise<LinkedAccount[]> {
  const db = await getDb();
  const active = await db.select<{ id: number }[]>("select id from assets where is_deleted = 0");
  const ids = new Set(active.map((a) => a.id));
  return connection.accounts
    .filter((a) => a.asset_id !== null && ids.has(a.asset_id))
    .map((a) => ({
      id: a.id,
      externalId: a.external_id,
      kind: a.kind,
      assetId: a.asset_id!,
      since: a.last_synced_at?.slice(0, 10) ?? null,
    }));
}

async function fetchData(
  connection: BankConnectionWithAccounts,
  accounts: LinkedAccount[],
  login: InteractiveLogin | null,
): Promise<SyncAccountData[]> {
  const vault = await getVaultOverview();
  if (vault.unreadable && connection.provider !== "scalable") throw new SyncError("vault_unreadable");
  switch (connection.provider) {
    case "enable_banking": {
      const session = vault.sessions[String(connection.id)];
      if (!vault.enableBanking || !session) throw new SyncError("missing_credentials");
      return new EnableBankingClient().fetchAccounts(session, accounts);
    }
    case "scalable":
      return fetchScalable(accounts);
    case "comdirect": {
      if (!vault.comdirect || !login) throw new SyncError("missing_credentials");
      return fetchAndLeave("client" in login ? login.client : await ComdirectClient.login(login.pin, login.onTan), accounts);
    }
    case "fints": {
      if (!login) throw new SyncError("missing_credentials");
      const source = { connectionId: connection.id };
      return fetchAndLeave("client" in login ? login.client : await FintsClient.login(source, login.pin, login.onTan, login.onChoice), accounts);
    }
  }
}

async function fetchAndLeave(client: BankClient, accounts: LinkedAccount[]): Promise<SyncAccountData[]> {
  try {
    return await client.fetchAccounts(accounts);
  } finally {
    await client.logout();
  }
}

const running = new Set<number>();

/** Ruft eine Verbindung ab. Fehler werden gespeichert und zurückgegeben, nicht geworfen. */
export async function syncConnection(connectionId: number, login: InteractiveLogin | null = null): Promise<SyncResult | null> {
  if (running.has(connectionId)) return null;
  const connection = await getBankConnection(connectionId);
  if (!connection) return null;

  running.add(connectionId);
  const result: SyncResult = {
    connectionId,
    name: connection.name,
    transactionsNew: 0,
    depotTransactionsNew: 0,
    corrections: [],
    error: null,
  };
  try {
    const accounts = await linkedAccounts(connection);
    if (accounts.length === 0) throw new SyncError("no_accounts");
    const data = await fetchData(connection, accounts, login);
    const now = new Date().toISOString();

    for (const account of accounts) {
      const accountData = data.find((d) => d.externalId === account.externalId);
      if (!accountData) continue;
      if (account.kind === "depot") {
        const applied = await applyDepotSync(
          account.assetId,
          { positions: accountData.positions, transactions: accountData.depotTransactions },
          "sync",
        );
        result.depotTransactionsNew += applied.transactionsNew;
      } else {
        const applied = await applyCashSync(account.assetId, accountData.transactions, accountData.balance);
        result.transactionsNew += applied.rowsNew;
        if (applied.balanceCorrectionCents !== 0) {
          result.corrections.push({ assetId: account.assetId, cents: applied.balanceCorrectionCents });
        }
      }
      await markConnectionAccountSynced(account.id, now);
    }
    await markBankConnectionSynced(connectionId, now);
  } catch (e) {
    const error = toSyncError(e);
    result.error = error;
    // Ein selbst abgebrochener Login ist kein Fehler der Verbindung.
    if (error.code !== "login_cancelled") {
      // Lässt sich der Fehler nicht speichern, sollen die übrigen Banken trotzdem drankommen.
      await setBankConnectionStatus(connectionId, error.needsReconnect ? "expired" : "error", error.message).catch(() => undefined);
    }
  } finally {
    running.delete(connectionId);
  }
  return result;
}

export async function getSyncSchedule(): Promise<SyncSchedule> {
  const [interval, time, weekday] = await Promise.all([getSetting("sync_interval"), getSetting("sync_time"), getSetting("sync_weekday")]);
  return { interval, time, weekday: Number(weekday) };
}

export async function saveSyncSchedule(schedule: SyncSchedule): Promise<void> {
  await setSetting("sync_interval", schedule.interval);
  await setSetting("sync_time", schedule.time);
  await setSetting("sync_weekday", String(schedule.weekday));
}

/** Nach einem Fehler nicht jede Minute noch einmal fragen. */
const RETRY_MS = 30 * 60_000;
const RATE_LIMIT_MS = HOURS_BETWEEN * 3_600_000;
const waitUntil = new Map<number | "prices", number>();
const mayTry = (key: number | "prices", now: Date) => now.getTime() >= (waitUntil.get(key) ?? 0);

/** Verbindungen, die ohne Zutun des Nutzers abrufbar und fällig sind. */
export function isDueForAutoSync(connection: BankConnectionWithAccounts, schedule: SyncSchedule, now: Date): boolean {
  if (needsPin(connection.provider) || connection.status === "expired") return false;
  return isDue(schedule, connection.last_sync_at, now);
}

/** Hier ist für jeden Abruf der Nutzer gefragt. Thesarium erinnert zur geplanten Zeit, „mehrmals am Tag“ heißt hier einmal die Woche. */
export function isWaitingForTan(connection: BankConnectionWithAccounts, schedule: SyncSchedule, now: Date): boolean {
  if (!needsPin(connection.provider) || connection.status === "expired") return false;
  return isDue(schedule.interval === "hours" ? { ...schedule, interval: "weekly" } : schedule, connection.last_sync_at, now);
}

let autoRun: Promise<AutoSyncResult> | null = null;

export interface AutoSyncResult {
  banks: SyncResult[];
  pricesUpdated: number;
}

/** Holt alles Fällige: Banken und Kurse. Ohne Internet bleibt es fällig und klappt beim nächsten Mal. */
export function runAutoSync(now = new Date()): Promise<AutoSyncResult> {
  autoRun ??= syncDue(now).finally(() => {
    autoRun = null;
  });
  return autoRun;
}

async function syncDue(now: Date): Promise<AutoSyncResult> {
  const done: AutoSyncResult = { banks: [], pricesUpdated: 0 };
  if (navigator.onLine === false) return done;
  // Ein gebremster Abruf geht weiter, auch wenn ihn jemand von Hand gestartet hat und sonst nichts geplant ist.
  // Klappt das nicht, etwa weil der Zugang zum Anbieter fehlt, sind die Banken trotzdem dran.
  const resumed = await resumePrices().catch((e) => console.warn("[Kurse] Fortsetzen fehlgeschlagen", e));
  if (resumed) done.pricesUpdated = resumed.updated;
  const schedule = await getSyncSchedule();
  if (schedule.interval === "off") return done;
  for (const connection of await listBankConnections()) {
    if (!isDueForAutoSync(connection, schedule, now) || !mayTry(connection.id, now)) continue;
    const result = await syncConnection(connection.id);
    if (!result) continue;
    done.banks.push(result);
    if (result.error) waitUntil.set(connection.id, now.getTime() + (result.error.code === "rate_limited" ? RATE_LIMIT_MS : RETRY_MS));
  }
  // Mehrmals am Tag regelt der Kursabruf seinen Abstand selbst, sonst gilt derselbe Plan wie für die Banken.
  const planned = schedule.interval !== "hours";
  if (mayTry("prices", now) && (!planned || isDue(schedule, await getSetting("quotes_last_refresh"), now))) {
    const prices = await refreshPrices(planned);
    done.pricesUpdated += prices.updated;
    if (prices.failed.length > 0 || prices.status === "disabled") waitUntil.set("prices", now.getTime() + RETRY_MS);
  }
  return done;
}
