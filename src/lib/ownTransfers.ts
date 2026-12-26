import type { AccountType, DepotKind } from "@/db/types";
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
  /** Verrechnungskonto eines Depots */
  is_settlement?: 0 | 1;
}

export interface TransferSide {
  booking_date: string;
  counterparty: string;
  purpose: string | null;
  /** IBAN der Gegenseite, falls die Bank sie mitliefert */
  counterpartyIban: string | null;
  depot_kind?: DepotKind | null;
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

/** Nur volle Namen zählen: „M. Mustermann“ könnte auch die Schwester sein. Genau so eingetragen gilt es. */
export function isOwnName(counterparty: string, ownNames: string[]): boolean {
  const present = words(counterparty);
  return ownNames.some((name) => {
    const own = words(name);
    if (own.length < 2) return false;
    if (own.some((w) => w.length < 2)) return own.join(" ") === present.join(" ");
    return own.every((w) => present.includes(w)) && present.length <= own.length + 4;
  });
}

/** Ein einzelnes Wort wie „Max“ träfe zu viele andere. */
export const isFullName = (name: string) => words(name).length >= 2;

export interface NameCount {
  name: string;
  count: number;
}

export const countOwnName = (name: string, counterparties: NameCount[]) =>
  counterparties.reduce((sum, c) => (isOwnName(c.name, [name]) ? sum + c.count : sum), 0);

const COMPANY = /\b(gmbh|mbh|ag|kg|ug|ohg|se|ek|ev|inc|ltd|shop|store|verein|stiftung|praxis|bank)\b|\d/;
const MAX_NAME_WORDS = 4;

/** Schreibweisen vom Kontoauszug, die zum Vornamen passen, aber noch nicht eingetragen sind. */
export function suggestOwnNames(personName: string, known: string[], counterparties: NameCount[]): NameCount[] {
  const [firstName] = words(personName);
  if (!firstName || firstName.length < 3) return [];
  const found = new Map<string, NameCount>();
  for (const { name, count } of counterparties) {
    const parts = words(name);
    if (parts.length < 2 || parts.length > MAX_NAME_WORDS || !parts.includes(firstName) || COMPANY.test(parts.join(" ")) || isOwnName(name, known)) continue;
    const key = [...parts].sort().join(" ");
    const entry = found.get(key);
    found.set(key, { name: entry && entry.count > count ? entry.name : name.trim(), count: (entry?.count ?? 0) + count });
  }
  return [...found.values()].filter((f) => f.count >= 2).sort((a, b) => b.count - a.count).slice(0, 4);
}

/** Kürzel im Kontonamen und der Name, unter dem der Broker auf dem Kontoauszug der Bank steht. */
const BROKER_ALIASES: [RegExp, RegExp][] = [
  [/\b(tr|trade republic)\b/, /\btrade republic\b/],
  [/\bscalable\b/, /\b(scalable|baader bank)\b/],
  [/\b(zero|finanzen)\b/, /\bfinanzen\b/],
  [/\b(ibkr|interactive)\b/, /\binteractive brokers\b/],
];

/** Nennt die Buchung den Broker, zu dem dieses Verrechnungskonto oder Depot gehört? */
function namesBrokerOf(counterparty: string, account: OwnAccount): boolean {
  if (account.is_settlement !== 1 && account.account_type !== "depot") return false;
  const text = normalizeCounterparty(counterparty);
  const known = BROKER_ALIASES.find(([name]) => name.test(normalizeCounterparty(account.name)));
  return known ? known[1].test(text) : BROKERS.test(text);
}

const CASH_MOVEMENT = /\b(einzahlung|auszahlung|deposit|withdrawal|incoming transfer|outgoing transfer)\b/;

function pointsToOwnAccount(side: TransferSide, other: OwnAccount, ownNames: string[]): boolean {
  const text = `${side.counterparty} ${side.purpose ?? ""}`;
  if (side.depot_kind === "deposit" || side.depot_kind === "withdrawal" || namesBrokerOf(side.counterparty, other)) return true;
  // Auf ein Verrechnungskonto zahlt nur sein Inhaber ein.
  if (side.account.is_settlement === 1 && CASH_MOVEMENT.test(normalizeCounterparty(text))) return true;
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

/** Geld auf Tagesgeld, Depot und dem Verrechnungskonto eines Depots gilt als gespart. */
export const isSavingAccount = (account: { account_type: string | null; is_settlement?: number } | null | undefined) =>
  account?.account_type === "tagesgeld" || account?.account_type === "depot" || account?.is_settlement === 1;

export type InvestmentKind = "wertpapieranlage" | "bausparen" | "private_rentenversicherung";

const BROKERS =
  /\b(trade republic|scalable capital|baader bank|flatex\w*|degiro|smartbroker\w*|finanzen\.?net zero|justtrade|etoro|interactive brokers|traders ?place|bitpanda|coinbase|kraken|bitvavo|bison app|bsdex|union investment|dekabank|deka investment\w*|dws|ebase|fnz bank|fondsdepot bank|fil fondsbank|growney|quirion|ginmon|whitebox|weltsparen|raisin|s ?broker|maxblue|lynx broker|captrader|trading 212|freedom24|bux|binance|bitstamp|crypto\.com|vanguard|amundi|visualvest|cominvest)\b/;

export const isBroker = (counterparty: string): boolean => BROKERS.test(normalizeCounterparty(counterparty));

const SECURITIES =
  /\b(wertpapier\w*|effekten\w*|sparplan\w*|savings plan|etfs?|depotuebertrag|aktien(?!gesellschaft)\w*|fonds(anteile|anlage|kauf|sparen)\w*|investmentfonds|optionsscheine?|bitcoin|kryptowaehrung\w*)\b/;
/** „Kauf 12 Stk. US0378331005“: Mit einer ISIN daneben ist klar, was gekauft wurde. */
const TRADE = /\b(kauf|verkauf|buy|sell|trade|order|ausfuehrung|zeichnung)\b/;
const ISIN = /\b[A-Z]{2}[A-Z0-9]{9}\d\b/;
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
  const isTrade = TRADE.test(text) && ISIN.test(`${tx.counterparty} ${tx.purpose ?? ""}`);
  return BROKERS.test(counterparty) || SECURITIES.test(text) || isTrade ? "wertpapieranlage" : null;
}
