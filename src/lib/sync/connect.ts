import { runInTransaction } from "@/db/client";
import type { AccountType, Asset, SyncProviderId } from "@/db/types";
import { shortProviderName, suggestAccountName, type NameableType } from "@/lib/accountNames";
import { saveOwnIban } from "@/lib/ownIban";
import { createAsset, listAssets } from "@/db/repositories/assets";
import {
  createBankConnection,
  deleteBankConnection,
  getBankConnection,
  getSyncedAssets,
  renewBankConnection,
  saveConnectionAccounts,
} from "@/db/repositories/bankConnections";
import { EnableBankingClient } from "./providers/enableBanking";
import { forgetFints } from "./providers/fints";
import type { BankClient, SyncAccount } from "./types";
import { getVaultOverview, saveComdirect, setSession } from "./vault";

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

/** Klarwert rechnet keine Währungen um (ADR-002). Andere Konten würden als Euro mitgezählt. */
export const isSupportedCurrency = (account: SyncAccount) => account.currency === "EUR";

const normalizeIban = (iban: string | null) => iban?.replace(/\s+/g, "").toUpperCase() || null;

export interface AccountOptions {
  choices: Record<string, AccountChoice>;
  /** Klarwert-Konten, die sich zuordnen lassen: noch nicht mit einer anderen Verbindung verknüpft */
  available: Asset[];
  /** Beim Erneuern: Jedes Konto ist schon zugeordnet, es gibt nichts zu fragen. */
  complete: boolean;
}

/** Schlägt je Bankkonto eine Zuordnung vor: gleiche IBAN gewinnt, sonst wird ein neues Konto angelegt. */
export async function suggestChoices(pending: PendingConnection, connectionId: number | null = null): Promise<AccountOptions> {
  const synced = await getSyncedAssets();
  const available = (await listAssets(true)).filter(
    (a) => a.kind === "account" && (!synced.has(a.id) || synced.get(a.id)?.id === connectionId),
  );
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
    const sameIban = iban ? available.find((a) => normalizeIban(a.iban) === iban) : undefined;
    if (before) {
      choices[account.externalId] = before.asset_id === null ? { mode: "skip" } : { mode: "existing", assetId: before.asset_id };
    } else if (sameIban) {
      choices[account.externalId] = { mode: "existing", assetId: sameIban.id };
    } else {
      const name = suggestName(pending, account, taken);
      taken.push(name);
      choices[account.externalId] = { mode: "new", name, accountType: guessAccountType(account) };
    }
  }
  const complete = known.length > 0 && pending.accounts.every((a) => known.some((k) => k.external_id === a.externalId));
  return { choices, available, complete };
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
        // An der eigenen IBAN erkennt Klarwert Umbuchungen am sichersten.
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

/** Trennt eine Verbindung und entfernt ihre Zugangsdaten. Konten und Buchungen bleiben erhalten. */
export async function disconnect(connectionId: number): Promise<void> {
  const connection = await getBankConnection(connectionId);
  if (!connection) return;
  const vault = await getVaultOverview();
  const session = vault.sessions[String(connectionId)];
  if (connection.provider === "enable_banking" && vault.enableBanking && session) {
    // Die Freigabe bei der Bank läuft sonst weiter. Schlägt das fehl, läuft sie zum Enddatum aus.
    await new EnableBankingClient().endSession(session).catch(() => undefined);
  }
  await deleteBankConnection(connectionId);
  await setSession(connectionId, null);
  if (connection.provider === "comdirect") await saveComdirect(null);
  if (connection.provider === "fints") await forgetFints(connectionId);
}
