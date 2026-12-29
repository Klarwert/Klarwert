import { runInTransaction } from "@/db/client";
import type { AccountType, Asset, BankConnection, SyncProviderId } from "@/db/types";
import { shortProviderName, suggestAccountName, type NameableType } from "@/lib/accountNames";
import { saveOwnIban } from "@/lib/ownIban";
import { createAsset, listAssets } from "@/db/repositories/assets";
import {
  createBankConnection,
  deleteBankConnection,
  getBankConnection,
  getSyncedAssets,
  listBankConnections,
  renewBankConnection,
  saveConnectionAccounts,
  setBankConnectionStatus,
} from "@/db/repositories/bankConnections";
import { EnableBankingClient } from "./providers/enableBanking";
import { forgetFints } from "./providers/fints";
import { toSyncError, type BankClient, type SyncAccount } from "./types";
import { deleteVault, getVaultOverview, saveComdirect, setSession } from "./vault";

/** Ergebnis der Anmeldung bei einem Anbieter, bevor der Nutzer seine Konten zuordnet. */
export interface PendingConnection {
  provider: SyncProviderId;
  name: string;
  /** Nur Angaben ohne Geheimnis, z. B. der Bankname für eine erneute Anmeldung */
  config: Record<string, unknown>;
  validUntil: string | null;
  accounts: SyncAccount[];
  /** Enable Banking: Sitzung, kommt in die verschlüsselte Datei mit den Zugangsdaten */
  sessionId?: string;
  /** comdirect und FinTS: noch angemeldeter Zugang für den ersten Abruf */
  client?: BankClient;
}

export type AccountChoice =
  | { mode: "new"; name: string; accountType: AccountType }
  | { mode: "existing"; assetId: number }
  | { mode: "skip" };

/** Thesarium rechnet keine Währungen um (ADR-002). Andere Konten würden als Euro mitgezählt. */
export const isSupportedCurrency = (account: SyncAccount) => account.currency === "EUR";

const normalizeIban = (iban: string | null) => iban?.replace(/\s+/g, "").toUpperCase() || null;

export interface AccountOptions {
  choices: Record<string, AccountChoice>;
  /** Thesarium-Konten, die sich zuordnen lassen: frei oder bisher über einen anderen Weg zur selben Bank abgerufen */
  available: Asset[];
  /** Diese Konten wechseln den Weg: Konto-ID → bisherige Verbindung */
  moving: Map<number, BankConnection>;
  /** Beim Erneuern: Jedes Konto ist schon zugeordnet, es gibt nichts zu fragen. */
  complete: boolean;
}

/** Schlägt je Bankkonto eine Zuordnung vor: gleiche IBAN gewinnt, sonst wird ein neues Konto angelegt. */
export async function suggestChoices(pending: PendingConnection, connectionId: number | null = null): Promise<AccountOptions> {
  const synced = await getSyncedAssets();
  const ibans = new Set(pending.accounts.map((a) => normalizeIban(a.iban)).filter(Boolean));
  const moving = new Map([...synced].filter(([, connection]) => connection.id !== connectionId));
  // Wer dieselbe Bank auf einem zweiten Weg verbindet, will seine Konten weiterführen. Als neue zählten sie doppelt.
  const otherWay = (c: BankConnection | undefined) => c?.provider !== pending.provider && c?.name.toLowerCase() === pending.name.toLowerCase();
  const available = (await listAssets(true)).filter(
    (a) => a.kind === "account" && (!moving.has(a.id) || ibans.has(normalizeIban(a.iban)) || otherWay(moving.get(a.id))),
  );
  const isDepot = (a: Asset) => a.account_type === "depot";
  const movingDepots = available.filter((a) => isDepot(a) && moving.has(a.id));
  const onlyDepot = pending.accounts.filter((a) => a.kind === "depot").length === 1 && movingDepots.length === 1 ? movingDepots[0] : undefined;
  const known = connectionId === null ? [] : ((await getBankConnection(connectionId))?.accounts ?? []);

  const taken = (await listAssets(true)).map((a) => a.name);
  const choices: Record<string, AccountChoice> = {};
  for (const account of pending.accounts) {
    if (!isSupportedCurrency(account)) {
      choices[account.externalId] = { mode: "skip" };
      continue;
    }
    const before = known.find((k) => k.external_id === account.externalId);
    const iban = normalizeIban(account.iban);
    const sameIban = iban ? available.find((a) => normalizeIban(a.iban) === iban && isDepot(a) === (account.kind === "depot")) : undefined;
    // Ein Depot hat keine IBAN. Gibt es auf beiden Wegen genau eins, ist es dasselbe.
    const same = sameIban ?? (account.kind === "depot" ? onlyDepot : undefined);
    if (before) {
      choices[account.externalId] = before.asset_id === null ? { mode: "skip" } : { mode: "existing", assetId: before.asset_id };
    } else if (same) {
      choices[account.externalId] = { mode: "existing", assetId: same.id };
    } else {
      const name = suggestName(pending, account, taken);
      taken.push(name);
      choices[account.externalId] = { mode: "new", name, accountType: guessAccountType(account) };
    }
  }
  const complete = known.length > 0 && pending.accounts.every((a) => known.some((k) => k.external_id === a.externalId));
  return { choices, available, moving, complete };
}

/** „C24 Giro“. Mehrere gleiche Konten behalten den Namen der Bank, damit man sie unterscheiden kann. */
export function suggestName(pending: PendingConnection, account: SyncAccount, taken: string[], type: AccountType = guessAccountType(account)): string {
  const same = pending.accounts.filter((a) => a.kind === account.kind && guessAccountType(a) === guessAccountType(account));
  const distinct = same.length > 1 && new Set(same.map((a) => a.name)).size === same.length;
  if (distinct) return `${shortProviderName(pending.name)} ${account.name}`.slice(0, 60);
  const label: NameableType = pending.provider === "scalable" && account.kind === "cash" ? "settlement" : type;
  return suggestAccountName(pending.name, label, taken);
}

function guessAccountType(account: SyncAccount): AccountType {
  if (account.kind === "depot") return "depot";
  if (account.card) return "kreditkarte";
  if (/tagesgeld|spar/i.test(account.name)) return "tagesgeld";
  if (/kredit|visa|master/i.test(account.name)) return "kreditkarte";
  return "giro";
}

/** Legt die Verbindung samt Konten an, oder erneuert eine abgelaufene. Liefert die Verbindungs-ID. */
export async function saveConnection(
  pending: PendingConnection,
  choices: Record<string, AccountChoice>,
  ownerIds: number[],
  connectionId: number | null = null,
): Promise<number> {
  const id = await runInTransaction(async (db) => {
    let target = connectionId;
    if (target === null) target = await createBankConnection(pending);
    else await renewBankConnection(target, pending.validUntil);

    const rows = [];
    for (const account of pending.accounts) {
      const choice = isSupportedCurrency(account) ? (choices[account.externalId] ?? { mode: "skip" }) : { mode: "skip" as const };
      let assetId: number | null = null;
      if (choice.mode === "existing") {
        assetId = choice.assetId;
        // Ein Konto bekommt seine Daten nur auf einem Weg, sonst stünden Buchungen bald doppelt da.
        await db.execute("update bank_connection_accounts set asset_id = null where asset_id = $1 and connection_id <> $2", [assetId, target]);
        // An der eigenen IBAN erkennt Thesarium Umbuchungen am sichersten.
        await saveOwnIban(db, assetId, account.iban);
      }
      if (choice.mode === "new") {
        assetId = await createAsset({
          name: choice.name.trim() || account.name,
          kind: "account",
          account_type: account.kind === "depot" ? "depot" : choice.accountType,
          iban: account.iban,
          is_settlement: pending.provider === "scalable" && account.kind === "cash",
          owner_ids: ownerIds,
        });
      }
      rows.push({
        external_id: account.externalId,
        name: account.name,
        iban: account.iban,
        kind: account.kind,
        currency: account.currency,
        asset_id: assetId,
      });
    }
    await saveConnectionAccounts(target, rows, db);
    return target;
  });
  if (pending.sessionId) await setSession(id, pending.sessionId);
  await pending.client?.remember?.(id);
  return id;
}

/**
 * Beendet die Freigabe bei der Bank, sonst gilt sie dort bis zum Enddatum weiter. `false`: hat nicht geklappt.
 * Eine schon abgelaufene oder widerrufene gilt als beendet. Ohne den Schlüssel von Enable Banking geht es nicht.
 */
async function endPermission(session: string | undefined, hasKey: boolean): Promise<boolean> {
  if (!session) return true;
  if (!hasKey) return false;
  try {
    await new EnableBankingClient().endSession(session);
    return true;
  } catch (e) {
    return toSyncError(e).code === "session_expired";
  }
}

/**
 * Löscht alle Zugangsdaten zu Banken und beendet vorher die Freigaben. Die Verbindungen bleiben zum Neuanmelden stehen.
 * Liefert die Banken, deren Freigabe sich nicht beenden ließ.
 */
export async function forgetCredentials(): Promise<string[]> {
  const vault = await getVaultOverview();
  const connections = await listBankConnections();
  const names = new Map(connections.map((c) => [String(c.id), c.name]));
  const stillGranted: string[] = [];
  // Nach den Sitzungen, nicht nach den Verbindungen: Nach einem Zurücksetzen gibt es die Verbindung nicht mehr.
  for (const [id, session] of Object.entries(vault.sessions)) {
    if (!(await endPermission(session, vault.enableBanking !== null))) stillGranted.push(names.get(id) ?? "Enable Banking");
  }
  await deleteVault();
  // Scalable meldet sich über sein eigenes Programm an, dort gibt es hier nichts zu entfernen.
  for (const c of connections) if (c.provider !== "scalable") await setBankConnectionStatus(c.id, "expired", null);
  return stillGranted;
}

/**
 * Trennt Verbindungen, deren Konten alle auf einen anderen Weg gewechselt sind. Erst aufrufen, wenn der neue klappt.
 * Liefert die Banken, deren Freigabe sich dabei nicht beenden ließ.
 */
export async function disconnectReplaced(connectionIds: number[]): Promise<string[]> {
  const stillGranted: string[] = [];
  for (const id of connectionIds) {
    const connection = await getBankConnection(id);
    if (!connection || connection.accounts.some((a) => a.asset_id !== null)) continue;
    if (!(await disconnect(id))) stillGranted.push(connection.name);
  }
  return stillGranted;
}

/**
 * Trennt eine Verbindung und entfernt ihre Zugangsdaten. Konten und Buchungen bleiben erhalten.
 * `false`: Getrennt, aber die Freigabe bei der Bank ließ sich nicht beenden.
 */
export async function disconnect(connectionId: number): Promise<boolean> {
  const connection = await getBankConnection(connectionId);
  if (!connection) return true;
  const vault = await getVaultOverview();
  const ended = await endPermission(vault.sessions[String(connectionId)], vault.enableBanking !== null);
  await deleteBankConnection(connectionId);
  await setSession(connectionId, null);
  if (connection.provider === "comdirect") await saveComdirect(null);
  if (connection.provider === "fints") await forgetFints(connectionId);
  return ended;
}
