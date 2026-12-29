import { AppError } from "@/lib/errors";
import { safeErrorText } from "@/lib/personalData";
import type { AssetClass, DepotKind, DepotTransactionType, SyncProviderId } from "@/db/types";

/** Einheitliche Form, in die jeder Anbieter seine Antworten übersetzt. */

export interface SyncAccount {
  /** Beim Anbieter dauerhaft gleiche Kennung, nicht die einer einzelnen Sitzung. */
  externalId: string;
  name: string;
  iban: string | null;
  kind: "cash" | "depot";
  currency: string;
  /** Die Bank nennt es ausdrücklich eine Kreditkarte. */
  card?: boolean;
}

export interface SyncCashTransaction {
  /** Kennung beim Anbieter, null wenn die Bank keine liefert. */
  syncId: string | null;
  bookingDate: string;
  valueDate: string | null;
  /** Ausgabe negativ, Einnahme positiv */
  amountCents: number;
  counterparty: string;
  counterpartyIban: string | null;
  purpose: string | null;
  /** Gesetzt, wenn die Buchung zum Depot gehört, zum Beispiel ein Wertpapierkauf */
  depotKind?: DepotKind;
}

export interface SyncBalance {
  cents: number;
  /** Bis einschließlich dieses Tages sind Buchungen im Kontostand enthalten. */
  date: string;
}

export interface SyncDepotPosition {
  isin: string;
  name: string;
  shares: number;
  /** Einstandskurs je Stück in Cent, null wenn unbekannt */
  purchasePriceCents: number | null;
  /** Aktueller Kurs je Stück in Cent, null wenn unbekannt */
  priceCents: number | null;
  priceDate: string | null;
  currency: string;
  assetClass?: AssetClass;
}

export interface SyncDepotTransaction {
  externalId: string | null;
  date: string;
  type: DepotTransactionType;
  isin: string | null;
  name: string;
  /** Positiv, nur bei 'split' mit Vorzeichen */
  shares: number;
  /** Geldfluss inkl. Gebühren und Steuern: Kauf negativ, Verkauf und Dividende positiv */
  amountCents: number;
  feeCents: number;
  taxCents: number;
  currency: string;
  assetClass?: AssetClass;
}

export interface SyncAccountData {
  externalId: string;
  /** null = der Anbieter nennt keinen Kontostand */
  balance: SyncBalance | null;
  transactions: SyncCashTransaction[];
  /** null = der Anbieter liefert keinen Bestand, er wird aus den Buchungen berechnet */
  positions: SyncDepotPosition[] | null;
  depotTransactions: SyncDepotTransaction[];
}

export interface TanChallenge {
  /** `bankTan` und `bankApp`: Die Bank erklärt selbst in `text`, was zu tun ist (FinTS). */
  type: "push" | "photo" | "sms" | "app" | "bankTan" | "bankApp";
  /** Bild als Base64-PNG, bei mobileTAN die Rufnummer */
  challenge: string | null;
  text?: string;
  /** Die Bank erlaubt kein Nachfragen von selbst. Dann bestätigt der Nutzer, dass er freigegeben hat. */
  confirm?: boolean;
}

/** Liefert die eingegebene TAN, null bei Abbruch. Bei einer Freigabe in der App nur Anzeige, das Ergebnis zählt nicht. */
export type TanHandler = (challenge: TanChallenge, signal: AbortSignal) => Promise<string | null>;

export interface WantedAccount {
  externalId: string;
  kind: "cash" | "depot";
  /** Letzter erfolgreicher Abruf (yyyy-MM-dd), null beim ersten Mal */
  since: string | null;
}

/** Angemeldeter Zugang zu einer Bank, die für jeden Abruf PIN und TAN verlangt */
export interface BankClient {
  fetchAccounts(wanted: WantedAccount[]): Promise<SyncAccountData[]>;
  /** Merkt sich Angaben zur neuen Verbindung */
  remember?(connectionId: number): Promise<void>;
  logout(): Promise<void>;
}

/** Diese Wege speichern die PIN nicht. Abrufen geht nur, wenn der Nutzer dabei ist. */
export const needsPin = (provider: SyncProviderId): boolean => provider === "comdirect" || provider === "fints";

export type SyncErrorCode =
  | "network"
  | "rate_limited"
  | "bank_unavailable"
  | "session_expired"
  | "missing_credentials"
  | "vault_unreadable"
  | "invalid_credentials"
  | "invalid_key"
  | "app_inactive"
  | "no_accounts"
  | "accounts_not_linked"
  | "login_cancelled"
  | "login_failed"
  | "login_timeout"
  | "tan_timeout"
  | "tan_locked"
  | "not_installed"
  | "program_unconfirmed"
  | "not_registered"
  | "access_locked"
  | "pin_stopped"
  | "method_unsupported"
  | "no_fints_accounts"
  | "unexpected";

/** Fehler mit festem Code. Die Oberfläche übersetzt den Code in eine Erklärung samt nächstem Schritt. */
export class SyncError extends AppError {
  readonly code: SyncErrorCode;

  constructor(code: SyncErrorCode, technicalDetail?: string) {
    super(technicalDetail ? `${code}: ${technicalDetail}` : code, technicalDetail);
    this.code = code;
  }

  /** Geht es nur weiter, wenn der Nutzer die Verbindung selbst erneuert? */
  get needsReconnect(): boolean {
    return ["session_expired", "missing_credentials", "vault_unreadable", "program_unconfirmed"].includes(this.code);
  }
}

export function toSyncError(error: unknown): SyncError {
  if (error instanceof SyncError) return error;
  return new SyncError("unexpected", safeErrorText(error));
}
