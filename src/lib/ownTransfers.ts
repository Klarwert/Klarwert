import type { AccountType } from "@/db/types";
import { daysBetween } from "@/lib/portfolio/performance";
import { normalizeCounterparty } from "@/lib/stringNormalization";

/** Erkennt Buchungen zwischen eigenen Konten und Geld, das angelegt wird. Reine Logik ohne Datenbank. */

export interface OwnAccount {
  id: number;
  name: string;
  account_type: AccountType | null;
  /** Normalisierte IBAN oder andere Kontokennung */
  identifier: string | null;
  default_sparzweck_id: number | null;
}

export interface TransferSide {
  booking_date: string;
  counterparty: string;
  purpose: string | null;
  /** IBAN der Gegenseite, falls die Bank sie mitliefert */
  counterpartyIban: string | null;
  account: OwnAccount;
}

/** sure: ohne Rückfrage übernehmen, likely: vorschlagen, weak: nur Betrag und Datum passen, no: widerspricht sich */
export type TransferJudgement = "sure" | "likely" | "weak" | "no";

/** Banken buchen über Wochenenden und Feiertage erst Tage später. Ohne weiteren Hinweis bleibt das Fenster eng. */
export const MAX_GAP_DAYS = 5;
const WEAK_GAP_DAYS = 2;

const TRANSFER_WORDS =
  /\b(umbuchung\w*|(konto|eigen)?uebertrag\w*|eigene[sn]? (konto|girokonto|tagesgeld\w*|sparkonto|depot|giro)|sparrate|sparen|ruecklage\w*|tagesgeld\w*|sparkonto|verrechnungskonto|kreditkarten?(abrechnung|ausgleich|zahlung|konto)|top ?up|own account|internal transfer)\b/;

/** Zu allgemein, um ein bestimmtes Konto zu meinen */
const GENERIC_NAME = new Set(["konto", "giro", "girokonto", "tagesgeld", "tagesgeldkonto", "sparkonto", "depot", "kreditkarte", "gemeinschaftskonto", "bank", "mein", "meine", "unser", "das", "und", "von"]);

const words = (text: string) => normalizeCounterparty(text).split(/[^a-z0-9]+/).filter(Boolean);

/** Nur volle Namen zählen: „M. Mustermann“ könnte auch die Schwester sein. */
export function isOwnName(counterparty: string, ownNames: string[]): boolean {
  const present = words(counterparty);
  return ownNames.some((name) => {
    const own = words(name);
    if (own.length < 2 || own.some((w) => w.length < 2)) return false;
    return own.every((w) => present.includes(w)) && present.length <= own.length + 4;
  });
}

function pointsToOwnAccount(side: TransferSide, other: OwnAccount, ownNames: string[]): boolean {
  const text = `${side.counterparty} ${side.purpose ?? ""}`;
  if (isOwnName(side.counterparty, ownNames) || TRANSFER_WORDS.test(normalizeCounterparty(text))) return true;
  const present = new Set(words(text));
  return words(other.name).some((w) => w.length >= 3 && !GENERIC_NAME.has(w) && present.has(w));
}

/** Zwei Buchungen mit gleichem Betrag und umgekehrtem Vorzeichen auf verschiedenen Konten: Gehören sie zusammen? */
export function judgeTransfer(a: TransferSide, b: TransferSide, ownNames: string[]): TransferJudgement {
  const gap = Math.abs(daysBetween(a.booking_date, b.booking_date));
  if (gap > MAX_GAP_DAYS) return "no";

  const pairs = [
    [a.counterpartyIban, b.account.identifier],
    [b.counterpartyIban, a.account.identifier],
  ];
  if (pairs.some(([iban, own]) => iban && own && iban === own)) return "sure";
  if (pairs.some(([iban, own]) => iban && own && iban !== own)) return "no";

  const hints = [pointsToOwnAccount(a, b.account, ownNames), pointsToOwnAccount(b, a.account, ownNames)].filter(Boolean).length;
  if (hints === 2) return "sure";
  if (hints === 1) return "likely";
  return gap <= WEAK_GAP_DAYS ? "weak" : "no";
}

export const isSavingAccount = (type: AccountType | null | undefined) => type === "tagesgeld" || type === "depot";

export type InvestmentKind = "wertpapieranlage" | "bausparen" | "private_rentenversicherung";

const BROKERS =
  /\b(trade republic|scalable capital|baader bank|flatex\w*|degiro|smartbroker\w*|finanzen\.?net zero|justtrade|etoro|interactive brokers|traders ?place|bitpanda|coinbase|kraken|bitvavo|bison app|bsdex|union investment|dekabank|deka investment\w*|dws|ebase|fnz bank|fondsdepot bank|fil fondsbank|growney|quirion|ginmon|whitebox|weltsparen|raisin)\b/;
const SECURITIES = /\b(wertpapier\w*|effekten\w*|sparplan\w*|savings plan|etf|depotuebertrag)\b/;
const NOT_SAVED = /\b(dividende\w*|ertraegnis\w*|ausschuettung\w*|zins\w*|kupon\w*|\w*steuer\w*|\w*gebuehr\w*|entgelt\w*|kreditkarte\w*)\b/;
const BUILDING_SAVINGS = /\b(bauspar\w*|schwaebisch hall|lbs)\b/;
const PENSION = /\b(riester\w*|ruerup\w*|basisrente\w*|fondsgebunden\w*)\b/;

/** Geld, das in Wertpapiere, Bausparen oder Vorsorge fließt, ist gespart und nicht ausgegeben. */
export function detectInvestment(tx: { counterparty: string; purpose: string | null; amount_cents: number }): InvestmentKind | null {
  const counterparty = normalizeCounterparty(tx.counterparty);
  const text = `${counterparty} ${normalizeCounterparty(tx.purpose)}`;
  if (NOT_SAVED.test(text)) return null;
  if (BUILDING_SAVINGS.test(text)) return "bausparen";
  if (tx.amount_cents < 0 && PENSION.test(text)) return "private_rentenversicherung";
  // Broker nur als Empfänger: Im Verwendungszweck stünde auch „Buch über Trade Republic“.
  return BROKERS.test(counterparty) || SECURITIES.test(text) ? "wertpapieranlage" : null;
}
