/**
 * Händler-Matching Utilities: Normalisierung, Zahlungsdienstleister-Extraktion & Fuzzy-Similarity
 */

// Normalisierung kommt aus der zentralen Utility – importiert für lokale Nutzung und re-exportiert für Abwärtskompatibilität
import type { MerchantAlias } from "@/db/types";
import { payeeName } from "@/lib/payeeName";
import { normalizeCounterparty } from "@/lib/stringNormalization";
export { normalizeCounterparty } from "@/lib/stringNormalization";


export interface PayeeText {
  counterparty: string;
  purpose?: string | null;
  /** Laden aus dem Aktivitätsbericht von PayPal, siehe lib/paymentDetails.ts */
  real_payee?: string | null;
}

/** Blockliste für reine Zahlungsdienstleister (ohne auflösbaren Händler) */
const PAYMENT_PROVIDER_BLOCKLIST = new Set([
  "paypal",
  "paypal europe",
  "paypal europe sarl",
  "klarna",
  "klarna bank",
  "klarna ab",
  "stripe",
  "sumup",
  "mollie",
  "adyen",
  "ratepay",
  "payone",
]);

/**
 * Extrahiert den eigentlichen Händlernamen aus PayPal / Klarna / Stripe Transaktionen.
 * Gibt null zurück, wenn kein Dienstleister erkannt wurde oder die Extraktion fehlschlug.
 */
export function extractMerchantFromPaymentProvider(tx: PayeeText): { merchantName: string | null; extractedFrom: "counterparty" | "purpose" | null } {
  const cp = tx.counterparty.trim();
  const cpLower = cp.toLowerCase();

  // 1. PayPal im Counterparty-Feld (z.B. "PAYPAL *REWE ONLINE", "PP.1234.PAYPAL *SPOTIFY")
  if (cpLower.includes("paypal") || cpLower.startsWith("pp.")) {
    // Versuche Empfänger nach '*' oder 'paypal' im counterparty-String zu parsen
    const starMatch = cp.match(/(?:paypal|pp\.\d+)\s*\*\s*([^,*]+)/i);
    if (starMatch && starMatch[1].trim().length > 1) {
      const extracted = starMatch[1].trim();
      if (!PAYMENT_PROVIDER_BLOCKLIST.has(extracted.toLowerCase())) {
        return { merchantName: extracted, extractedFrom: "counterparty" };
      }
    }


  }

  // 2. Klarna im Counterparty-Feld (z.B. "Klarna / Zalando", "Klarna AB - Spotify")
  if (cpLower.includes("klarna")) {
    const slashMatch = cp.match(/klarna(?:\s+ab|\s+bank)?\s*[-/:*]\s*([^,*]+)/i);
    if (slashMatch && slashMatch[1].trim().length > 1) {
      const extracted = slashMatch[1].trim();
      if (!PAYMENT_PROVIDER_BLOCKLIST.has(extracted.toLowerCase())) {
        return { merchantName: extracted, extractedFrom: "counterparty" };
      }
    }

  }

  // 3. Stripe im Counterparty-Feld
  if (cpLower.includes("stripe")) {
    const stripeMatch = cp.match(/stripe\s*\*\s*([^,*]+)/i);
    if (stripeMatch && stripeMatch[1].trim().length > 1) {
      return { merchantName: stripeMatch[1].trim(), extractedFrom: "counterparty" };
    }
  }

  // 4. Viele nennen den Händler erst im Verwendungszweck: „Ihr Einkauf bei Zalando SE“, „Lidl sagt Danke“
  if (isPaymentProvider(cp)) {
    const shop = shopFromPurpose(tx.purpose ?? "");
    if (shop && !PAYMENT_PROVIDER_BLOCKLIST.has(shop.toLowerCase())) return { merchantName: shop, extractedFrom: "purpose" };
  }

  return { merchantName: null, extractedFrom: null };
}

/** Banken brechen lange Texte mitten im Wort um: „Ihr Einkau f bei“. */
const broken = (word: string) => [...word].join("\\s?");
const PURCHASE = ["einkauf", "zahlung", "bestellung"].map(broken).join("|");
const BOUGHT_AT = new RegExp(`(?:${PURCHASE})\\s*(?:${broken("bei")}[\\s:]*|${broken("an")}[\\s:]+)(.{2,})`, "i");
/** „PP.1234.PP . UBER, Ihr Einkauf bei“: Ist hinten abgeschnitten, steht der Laden noch davor. */
const NAMED_BEFORE = new RegExp(`(?:^|[./]\\s+)([^,;/]{2,60}?)\\s*,\\s*${broken("ihr")}e?\\s*(?:${PURCHASE})`, "i");
/** Hier hört der Name auf: Satzzeichen, Datum, Referenzen und die Kürzel der SEPA-Felder */
const AFTER_SHOP = /\s*(?:[,;/]| vom \d|\s\S*\d{5,}|\b(?:EREF|KREF|MREF|CRED|DEBT|SVWZ|ABWA|ABWE|IBAN|BIC|Mandats?(?:ref\w*|nummer)?|(?:Kunden|End-to-End-)?Ref(?:erenz|\.)?|Gl(?:ä|ae)ubiger\S*)\b[\s:+.-]).*$/i;

function shopFromPurpose(purpose: string): string | null {
  const clean = (name: string | undefined) => {
    const shop = (name ?? "").replace(/^.*\bPP\b[\s./]*/i, "").replace(AFTER_SHOP, "").replace(/^[\s.:-]+|[\s.:-]+$/g, "");
    return shop.length >= 2 && shop.length <= 60 && /\p{L}/u.test(shop) ? shop : null;
  };
  return clean(BOUGHT_AT.exec(purpose)?.[1]) ?? clean(NAMED_BEFORE.exec(purpose)?.[1]) ?? clean(/^([^,;/\d]{2,40}?) sagt danke\b/i.exec(purpose)?.[1]);
}

const PAYMENT_PROVIDERS = /\b(paypal|klarna|verifone|s\. ?payment solutions|payone|concardis|nexi germany|computop|telecash|unzer|worldline|secupay|vr payment|first data|elavon|evo payments)\b/i;

/** Der Name sagt nur, wie bezahlt wurde, nicht wofür. */
export const isPaymentProvider = (counterparty: string): boolean => PAYMENT_PROVIDERS.test(counterparty) || PAYMENT_PROVIDER_BLOCKLIST.has(normalizeCounterparty(counterparty));

/** Satzzeichen zählen nicht: „H&M“, „H & M“ und „h-m“ sind dasselbe. */
export const toWords = (normalized: string): string => normalized.replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Ab dieser Länge ist ein Name auch mitten in einem Wort eindeutig („zalandopayments“). */
const MIN_INSIDE_WORD = 6;

/** Steckt der bekannte Name im Text der Buchung? Ganze Wörter, sonst wäre „obi“ in „Mobilfunk“ ein Baumarkt. */
export function containsName(targetWords: string, nameWords: string, insideWords = true): boolean {
  if (!targetWords || !nameWords) return false;
  if (` ${targetWords} `.includes(` ${nameWords} `)) return true;
  return insideWords && nameWords.length >= MIN_INSIDE_WORD && targetWords.includes(nameWords);
}

/** Umgekehrt zählt nur ein Anfang: „Aldi“ passt zu „aldi süd“, „Süd“ allein nicht. */
export const isStartOfName = (targetWords: string, nameWords: string): boolean => targetWords.length >= 3 && `${nameWords} `.startsWith(`${targetWords} `);

/** Allein meinen diese Wörter eher eine eigene Überweisung („Depot“) als einen Laden, der so anfängt („Depot Gries Deco“). */
const EVERYDAY_WORDS = new Set(
  "amt auto baby bank buecher center central depot energie familie fit garten geschenk hamburg haus home ideal kinder kredit miete musik papa plan reise reisen spiele sport stadt treff urlaub verein wohnung zeit".split(" "),
);

/** Nur der Anfang des Namens stand da. Jeder andere Treffer geht vor, sonst würde „ALDI“ zu ALDI TALK. */
const START_OF_NAME_SCORE = 0.82;

type NamePattern = Pick<MerchantAlias, "match_type" | "match_field" | "match_value">;

export interface PreparedPattern {
  type: NamePattern["match_type"];
  field: NamePattern["match_field"];
  value: string;
  normalized: string;
  words: string;
  trigrams: Set<string>;
  regex: RegExp | null;
}

export function preparePattern({ match_type, match_field, match_value }: NamePattern): PreparedPattern {
  const normalized = match_type === "name_exact" || match_type === "name_fuzzy" ? normalizeCounterparty(match_value) : "";
  return { type: match_type, field: match_field, value: match_value, normalized, words: toWords(normalized), trigrams: getTrigrams(normalized), regex: match_type === "regex" ? toRegex(match_value) : null };
}

function toRegex(pattern: string): RegExp | null {
  try {
    return new RegExp(pattern, "i");
  } catch {
    return null;
  }
}

interface TargetText {
  raw: string;
  normalized: string;
  words: string;
  /** Ohne Filialnummer und „sagt Danke“ */
  core: string;
  trigrams: Set<string>;
}

export interface MatchTarget {
  counterparty: TargetText;
  purpose: TargetText;
}

const SHOP_NOISE = /\b(sagt|dankt?e?|vielen dank|filiale|fil)\b|\b\d{2,}\b/g;

/** Kein Verwendungszweck ist länger. Die Grenze hält auch ungünstige Suchmuster schnell. */
const MAX_REGEX_INPUT = 500;

export function prepareTarget(tx: PayeeText): MatchTarget {
  const text = (raw: string, name = raw): TargetText => {
    const normalized = normalizeCounterparty(name);
    return { raw: raw.slice(0, MAX_REGEX_INPUT), normalized, words: toWords(normalized), core: toWords(normalized.replace(SHOP_NOISE, " ")), trigrams: getTrigrams(normalized) };
  };
  const shop = shopBehind(tx);
  // Ein Muster wie „pizzeria“ soll auch den Laden hinter PayPal finden.
  return { counterparty: text(shop ? `${tx.counterparty} ${shop}` : tx.counterparty, realCounterparty(tx)), purpose: text(tx.purpose ?? "") };
}

/** Kartenleser kleiner Läden: „SumUp Beispielcafe“ */
const TERMINAL = /^(sumup|zettle|izettle|square)[ _*.]+(?=\S)/i;

/** Der Laden hinter PayPal und Co., soweit er bekannt ist */
const shopBehind = (tx: PayeeText): string | null => tx.real_payee || extractMerchantFromPaymentProvider(tx).merchantName;

/** Bei PayPal und Co. der eigentliche Händler, soweit er dabeisteht. */
export const realCounterparty = (tx: PayeeText): string => shopBehind(tx) ?? payeeName(tx.counterparty).replace(TERMINAL, "");

const PROVIDER_NAMES: [RegExp, string][] = [[/\bpaypal\b|^pp\./i, "PayPal"], [/\bklarna\b/i, "Klarna"], [/\bstripe\b/i, "Stripe"]];

/** So steht eine Buchung in Listen: der Laden und, wenn er nicht selbst abbucht, über wen bezahlt wurde. */
export function shownPayee(tx: PayeeText): { name: string; via: string | null } {
  const shop = shopBehind(tx);
  const via = shop ? PROVIDER_NAMES.find(([pattern]) => pattern.test(tx.counterparty))?.[1] : undefined;
  return shop && via ? { name: shop, via } : { name: tx.counterparty, via: null };
}

/** Ab hier ist es nicht mehr der Name: „sagt Danke“, Filial- und Kartennummern, Rechtsformen */
const AFTER_NAME = /[\s,/]+(?:sagt|dankt|filiale|fil|gmbh|mbh|ag|se|kg|ohg|ug|e\.? ?k|co|ltd|inc|s\.? ?a\.? ?r\.? ?l|\S*\d{2,}\S*)(?![\p{L}]).*$/iu;

/** Vorschlag für einen neuen Händler: „ROSSMANN 1234 MUENCHEN“ wird zu „Rossmann“. */
export function suggestMerchantName(tx: PayeeText): string {
  const full = realCounterparty(tx).trim();
  const name = full.replace(AFTER_NAME, "").replace(/[\s,;:*/-]+$/, "").trim();
  const short = name.length >= 2 ? name : full;
  // Banken schreiben gern alles groß. Kurze Wörter bleiben so, das sind meist Abkürzungen („DB“, „HUK“).
  return short === short.toUpperCase() ? short.replace(/\p{L}{4,}/gu, (word) => word[0] + word.slice(1).toLowerCase()) : short;
}

const textsOf = (pattern: PreparedPattern, target: MatchTarget) => (pattern.field === "any" ? [target.counterparty, target.purpose] : [target[pattern.field]]);

/** Wie sicher ein Text zu einem Muster passt, 0 = gar nicht. `insideWords`: auch mitten in einem Wort suchen. */
export function patternScore(pattern: PreparedPattern, target: MatchTarget, insideWords: boolean): number {
  const texts = textsOf(pattern, target);
  switch (pattern.type) {
    case "name_exact":
      return pattern.words !== "" && texts.some((text) => text.words === pattern.words || text.core === pattern.words) ? 0.95 : 0;
    case "name_fuzzy":
      if (texts.some((text) => containsName(text.words, pattern.words, insideWords))) return 0.9;
      return texts.some((text) => (insideWords || !EVERYDAY_WORDS.has(text.words)) && isStartOfName(text.words, pattern.words)) ? START_OF_NAME_SCORE : 0;
    case "regex":
      return texts.some((text) => text.raw !== "" && pattern.regex?.test(text.raw)) ? 0.85 : 0;
    default:
      return 0;
  }
}

/** Trifft eines der Muster eines eigenen Händlers diese Buchung? */
export function matchesAny(patterns: PreparedPattern[], tx: PayeeText): boolean {
  const target = prepareTarget(tx);
  return patterns.some((pattern) => patternScore(pattern, target, true) > 0);
}

/** Tippfehler und Abkürzungen. Aufwendig, deshalb erst, wenn sonst nichts passt. `insideWords` wie bei `patternScore`. */
export function similarityScore(pattern: PreparedPattern, target: MatchTarget, insideWords: boolean): number {
  if (pattern.type !== "name_fuzzy" || pattern.normalized.length < MIN_INSIDE_WORD) return 0;
  const texts = textsOf(pattern, target).filter((text) => text.normalized && couldBeSimilar(text.normalized, pattern.normalized, 0.8));
  return Math.max(0, ...texts.map((text) => similarityOf(text, pattern, insideWords)));
}

/** Höher als dieses Verhältnis der Längen kann die Ähnlichkeit nicht werden. Spart den teuren Vergleich. */
export const couldBeSimilar = (a: string, b: string, minimum: number): boolean =>
  Math.min(a.length, b.length) / Math.max(a.length, b.length, 1) >= minimum * 0.6;

/**
 * Erzeugt Trigramme für einen String.
 */
function getTrigrams(str: string): Set<string> {
  const padded = `  ${str.toLowerCase()} `;
  const trigrams = new Set<string>();
  for (let i = 0; i < padded.length - 2; i += 1) {
    trigrams.add(padded.slice(i, i + 3));
  }
  return trigrams;
}

/**
 * Berechnet die Trigramm-Ähnlichkeit (Sørensen-Dice-Koeffizient auf Trigrammen) zwischen 0 und 1.
 */
function trigramSimilarity(triA: Set<string>, triB: Set<string>): number {
  let intersection = 0;
  for (const t of triA) {
    if (triB.has(t)) intersection += 1;
  }

  const total = triA.size + triB.size;
  if (total === 0) return 0;
  return (2 * intersection) / total;
}

/**
 * Berechnet Levenshtein-Distanz.
 */
export function calculateLevenshteinDistance(a: string, b: string): number {
  const matrix: number[][] = [];

  for (let i = 0; i <= b.length; i += 1) {
    matrix[i] = [i];
  }
  for (let j = 0; j <= a.length; j += 1) {
    matrix[0][j] = j;
  }

  for (let i = 1; i <= b.length; i += 1) {
    for (let j = 1; j <= a.length; j += 1) {
      if (b.charAt(i - 1) === a.charAt(j - 1)) {
        matrix[i][j] = matrix[i - 1][j - 1];
      } else {
        matrix[i][j] = Math.min(
          matrix[i - 1][j - 1] + 1, // replacement
          matrix[i][j - 1] + 1,     // insertion
          matrix[i - 1][j] + 1,     // deletion
        );
      }
    }
  }

  return matrix[b.length][a.length];
}

/**
 * Kombinierter Ähnlichkeitswert (0.0 bis 1.0) basierend auf Trigrammen und Levenshtein.
 */
export function calculateSimilarity(a: string, b: string): number {
  const prepare = (name: string) => ({ normalized: normalizeCounterparty(name), trigrams: getTrigrams(normalizeCounterparty(name)) });
  return similarityOf(prepare(a), prepare(b));
}

type PreparedName = Pick<PreparedPattern, "normalized" | "trigrams">;

/**
 * Beide Namen sind vorbereitet. Jeder unbekannte Empfänger wird mit über tausend Händlern verglichen.
 * `partCounts`: Der erste Name darf ein Teil des zweiten sein. Sonst wäre „Oma“ ein Treffer für „hbomax“.
 */
function similarityOf({ normalized: normA, trigrams: triA }: PreparedName, { normalized: normB, trigrams: triB }: PreparedName, partCounts = true): number {
  if (!normA || !normB) return 0;
  if (normA === normB) return 1;

  // Substring Match Bonus: Wenn einer das exakte Wort des anderen enthält
  if (normA.includes(normB) || (partCounts && normB.includes(normA))) {
    const lenRatio = Math.min(normA.length, normB.length) / Math.max(normA.length, normB.length);
    if (lenRatio >= 0.5) return Math.max(0.88, lenRatio);
  }

  const trigram = trigramSimilarity(triA, triB);
  // Unter diesem Wert kann auch der zweite, aufwendige Vergleich das Ergebnis nicht mehr über 0,6 heben.
  if (0.6 * trigram + 0.4 < 0.6) return 0.6 * trigram;
  const levDist = calculateLevenshteinDistance(normA, normB);
  const maxLen = Math.max(normA.length, normB.length);
  const levSim = maxLen > 0 ? 1 - levDist / maxLen : 0;

  return 0.6 * trigram + 0.4 * levSim;
}
