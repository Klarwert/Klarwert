import { runInTransaction } from "@/db/client";
import type { AccountType, Asset, SyncProviderId } from "@/db/types";
import { createAsset, listAssets } from "@/db/repositories/assets";
import {
  createBankConnection,
  deleteBankConnection,
  getBankConnection,
  getSyncedAssets,
  renewBankConnection,
  saveConnectionAccounts,
} from "@/db/repositories/bankConnections";
import type { ComdirectClient } from "./providers/comdirect";
import { EnableBankingClient } from "./providers/enableBanking";
import type { SyncAccount } from "./types";
import { readVault, setSession, updateVault } from "./vault";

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
  /** comdirect: noch angemeldeter Zugang für den ersten Abruf */
  client?: ComdirectClient;
}

export type AccountChoice =
  | { mode: "new"; name: string; accountType: AccountType }
  | { mode: "existing"; assetId: number }
  | { mode: "skip" };

/** Klarwert rechnet keine Währungen um (ADR-002). Andere Konten würden als Euro mitgezählt. */
export const isSupportedCurrency = (account: SyncAccount) => account.currency === "EUR";

const normalizeIban = (iban: string | null) => iban?.replace(/\s+/g, "").toUpperCase() || null;

export interface AccountOptions {
  choices: Record<string, AccountChoice>;
  /** Klarwert-Konten, die sich zuordnen lassen: noch nicht mit einer anderen Verbindung verknüpft */
  available: Asset[];
}

/** Schlägt je Bankkonto eine Zuordnung vor: gleiche IBAN gewinnt, sonst wird ein neues Konto angelegt. */
export async function suggestChoices(pending: PendingConnection, connectionId: number | null = null): Promise<AccountOptions> {
  const synced = await getSyncedAssets();
  const available = (await listAssets(true)).filter(
    (a) => a.kind === "account" && (!synced.has(a.id) || synced.get(a.id)?.id === connectionId),
  );
  const known = connectionId === null ? [] : ((await getBankConnection(connectionId))?.accounts ?? []);

  const choices: Record<string, AccountChoice> = {};
  for (const account of pending.accounts) {
    if (!isSupportedCurrency(account)) {
      choices[account.externalId] = { mode: "skip" };
      continue;
    }
    const before = known.find((k) => k.external_id === account.externalId);
    const iban = normalizeIban(account.iban);
    const sameIban = iban ? available.find((a) => normalizeIban(a.iban) === iban) : undefined;
    if (before) {
      choices[account.externalId] = before.asset_id === null ? { mode: "skip" } : { mode: "existing", assetId: before.asset_id };
    } else if (sameIban) {
      choices[account.externalId] = { mode: "existing", assetId: sameIban.id };
    } else {
      choices[account.externalId] = { mode: "new", name: account.name, accountType: guessAccountType(account) };
    }
  }
  return { choices, available };
}

function guessAccountType(account: SyncAccount): AccountType {
  if (account.kind === "depot") return "depot";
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
      if (choice.mode === "existing") assetId = choice.assetId;
      if (choice.mode === "new") {
        assetId = await createAsset({
          name: choice.name.trim() || account.name,
          kind: "account",
          account_type: account.kind === "depot" ? "depot" : choice.accountType,
          iban: account.iban,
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
  return id;
}

/** Trennt eine Verbindung und entfernt ihre Zugangsdaten. Konten und Buchungen bleiben erhalten. */
export async function disconnect(connectionId: number): Promise<void> {
  const connection = await getBankConnection(connectionId);
  if (!connection) return;
  const vault = await readVault();
  const session = vault.sessions[String(connectionId)];
  if (connection.provider === "enable_banking" && vault.enableBanking && session) {
    // Die Freigabe bei der Bank läuft sonst weiter. Schlägt das fehl, läuft sie zum Enddatum aus.
    await new EnableBankingClient(vault.enableBanking).endSession(session).catch(() => undefined);
  }
  await deleteBankConnection(connectionId);
  await setSession(connectionId, null);
  if (connection.provider === "comdirect") {
    await updateVault(({ comdirect: _removed, ...rest }) => rest);
  }
}
