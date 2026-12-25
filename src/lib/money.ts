import i18n from "@/i18n";
import { useSettingsStore } from "@/stores/settingsStore";

function getLocale(): string {
  return i18n.language === "en" ? "en-US" : "de-DE";
}

const formatters = new Map<string, Intl.NumberFormat>();

/** Einen Formatierer anzulegen ist teuer, ihn zu benutzen nicht. Lange Listen brauchen ihn tausendfach. */
function numberFormat(options: Intl.NumberFormatOptions): Intl.NumberFormat {
  const locale = getLocale();
  const key = `${locale}|${JSON.stringify(options)}`;
  let formatter = formatters.get(key);
  if (!formatter) {
    formatter = new Intl.NumberFormat(locale, options);
    formatters.set(key, formatter);
  }
  return formatter;
}

function getCurrencyFormatter(): Intl.NumberFormat {
  const currency = useSettingsStore.getState().currency || "EUR";
  return numberFormat({
    style: "currency",
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function getCompactCurrencyFormatter(): Intl.NumberFormat {
  const currency = useSettingsStore.getState().currency || "EUR";
  return numberFormat({
    style: "currency",
    currency,
    maximumFractionDigits: 0,
  });
}

function getNumberFormatter(): Intl.NumberFormat {
  return numberFormat({
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function getCompactNumberFormatter(): Intl.NumberFormat {
  return numberFormat({
    maximumFractionDigits: 0,
  });
}

const HIDDEN_AMOUNT = "••••";

const isPrivacyMode = () => useSettingsStore.getState().privacyMode;
const hidden = (currency?: string | null) => `${HIDDEN_AMOUNT} ${getCurrencySymbol(currency)}`;

/**
 * Formatiert Integer-Cents als lokalen Euro-Betrag, z. B. DE: "1.240,00 €", EN: "€1,240.00".
 * Immer EUR – für andere Währungen `formatAmount(cents, currency)` verwenden. Im Privatmodus "•••• €".
 */
export function formatEur(cents: number): string {
  return isPrivacyMode() ? hidden() : formatEurAlways(cents);
}

/** Wie `formatEur`, aber auch im Privatmodus lesbar: für Texte, die gespeichert statt angezeigt werden. */
export function formatEurAlways(cents: number): string {
  return getCurrencyFormatter().format(cents === 0 ? 0 : cents / 100); // sonst „-0,00 €“
}

/** Verdeckt Beträge in bereits gespeicherten Texten, solange der Privatmodus an ist. */
export function hideAmountsInText(text: string): string {
  if (!isPrivacyMode()) return text;
  return text.replace(/(?:[€$£]|CHF)\s?-?\d[\d.,]*|-?\d[\d.,]*\s?(?:[€$£]|CHF)/g, HIDDEN_AMOUNT);
}

/** Formatiert einen Anteil (0,125) als Prozentwert, z. B. DE: "12,5 %". `signed` setzt auch das Plus. */
export function formatPercent(ratio: number, options: { signed?: boolean; digits?: number } = {}): string {
  const digits = options.digits ?? 1;
  return numberFormat({
    style: "percent",
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
    signDisplay: options.signed ? "exceptZero" : "auto",
  }).format(ratio);
}

/** Verhältniszahl mit zwei Nachkommastellen, z. B. DE: "0,82". */
export const formatDecimal = (value: number): string => getNumberFormatter().format(value);

/** Stückzahl mit so vielen Nachkommastellen wie nötig, z. B. DE: "12,3457". */
export function formatShares(shares: number): string {
  return numberFormat({ maximumFractionDigits: 6 }).format(shares);
}

/**
 * Kurs je Stück. Zeigt bei Bedarf mehr als zwei Nachkommastellen, z. B. "0,0432 €" bei Kryptowerten.
 * Kurse sind keine Beträge und dürfen als einzige Werte Bruchteile von Cents haben.
 */
export function formatUnitPrice(cents: number): string {
  if (isPrivacyMode()) return hidden();
  const currency = useSettingsStore.getState().currency || "EUR";
  const digits = Math.abs(cents) >= 1000 ? 2 : Math.abs(cents) >= 100 ? 4 : 6;
  return numberFormat({ style: "currency", currency, minimumFractionDigits: 2, maximumFractionDigits: digits }).format(cents / 100);
}

/** Rundet einen Kurs in Euro auf Cent mit vier Nachkommastellen. */
export function toUnitPriceCents(price: number): number {
  return Math.round(price * 1_000_000) / 10_000;
}

/** Betrag mit Vorzeichen, z. B. "+120,00 €". */
export function formatEurSigned(cents: number): string {
  return `${cents > 0 ? "+" : ""}${formatEur(cents)}`;
}

/**
 * Liefert das Symbol der aktuell eingestellten Währung (z. B. "€", "$", "CHF") - für Beschriftungen
 * wie "Sparrate ({{currency}})", die sonst ein fest verdrahtetes "€" zeigen würden, egal welche
 * Währung eingestellt ist. Optional eine andere Währung übergeben (z. B. für einen konkreten Datensatz).
 */
export function getCurrencySymbol(currency?: string | null): string {
  const resolvedCurrency = currency || useSettingsStore.getState().currency || "EUR";
  try {
    const parts = numberFormat({ style: "currency", currency: resolvedCurrency }).formatToParts(0);
    return parts.find((p) => p.type === "currency")?.value ?? resolvedCurrency;
  } catch {
    return resolvedCurrency;
  }
}

/**
 * React-Hook-Variante von `getCurrencySymbol()`: abonniert die Währungs-Einstellung reaktiv, damit
 * Komponenten neu rendern, sobald sie in den Einstellungen geändert wird (ein reiner Funktionsaufruf
 * ohne Subscription würde nur beim nächsten ohnehin stattfindenden Rerender aktualisieren).
 */
export function useCurrencySymbol(): string {
  const currency = useSettingsStore((s) => s.currency);
  return getCurrencySymbol(currency);
}

/**
 * Formatiert einen Betrag in Cents für eine beliebige Währung.
 * Fallback auf `formatEur` wenn `currency === 'EUR'` oder keine Währung angegeben.
 */
export function formatAmount(cents: number, currency?: string | null): string {
  if (!currency || currency === "EUR") return formatEur(cents);
  if (isPrivacyMode()) return hidden(currency);
  try {
    return numberFormat({
      style: "currency",
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(cents / 100);
  } catch {
    // Falls die Währung unbekannt ist (z. B. ein Fehler in Drittdaten), sicher auf EUR-Format fallback
    return `${(cents / 100).toFixed(2)} ${currency}`;
  }
}

/** Formatiert Integer-Cents als kompakten Euro-Betrag ohne Cent-Stellen, z. B. DE: "1.240 €", EN: "€1,240". */
export function formatEurCompact(cents: number): string {
  if (isPrivacyMode()) return hidden();
  return getCompactCurrencyFormatter().format(Math.round(cents / 100));
}

/** Formatiert eine Betrags-Texteingabe beim Verlassen des Feldes mit lokalem Tausenderpunkt (ohne Währungssymbol). */
export function formatAmountInputOnBlur(input: string): string {
  const cents = parseAmountOrNaN(input);
  return Number.isNaN(cents) ? input : getNumberFormatter().format(cents / 100);
}

/** Formatiert eine Zahl mit lokalen Tausender-Punkten, z. B. DE: "100.000", EN: "100,000". */
export function formatNumberDe(num: number): string {
  return getCompactNumberFormatter().format(num);
}

/**
 * Y-Achsen-Beschriftung für Charts (Rechner u. a.): unter 1 Mio. € voller, gerundeter Betrag,
 * ab 1 Mio. € abgekürzt (z. B. DE: "1,2 Mio. €", EN: "€1.2M" o. ä.).
 */
export function formatAxisAmount(cents: number): string {
  if (isPrivacyMode()) return hidden();
  const amount = cents / 100;
  if (Math.abs(amount) >= 1_000_000) {
    const mio = amount / 1_000_000;
    const locale = getLocale();
    const currency = useSettingsStore.getState().currency || "EUR";
    
    // Create a temporary formatter just to get the currency symbol
    const parts = new Intl.NumberFormat(locale, { style: "currency", currency }).formatToParts(0);
    const symbolPart = parts.find(p => p.type === "currency");
    const symbol = symbolPart ? symbolPart.value : "€";

    if (locale === "en-US") {
      return `${symbol}${mio.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}M`;
    }
    return `${mio.toLocaleString("de-DE", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} Mio. ${symbol}`;
  }
  return formatEurCompact(cents);
}


/**
 * Normalisiert eine deutsche oder englische Zahleneingabe (Text) zu einem JS-Float nach der
 * "Letztes Zeichen gewinnt"-Regel: welches Zeichen (Komma/Punkt) zuletzt im String vorkommt, ist
 * der Dezimaltrenner, alle vorherigen Vorkommen desselben Zeichentyps sind Tausendertrenner.
 */
export function parseDecimalString(input: string): number {
  let normalized = input.trim().replace(/[€$\s+]/g, "");
  const lastComma = normalized.lastIndexOf(",");
  const lastPoint = normalized.lastIndexOf(".");

  if (lastComma === -1 && lastPoint === -1) {
    // Weder noch: Ganzzahl
  } else if (lastPoint === -1) {
    // Nur Komma -> letztes Komma ist Dezimaltrenner
    normalized =
      normalized.substring(0, lastComma).replace(/,/g, "") +
      "." +
      normalized.substring(lastComma + 1);
  } else if (lastComma === -1) {
    // Nur Punkt -> letzter Punkt ist Dezimaltrenner
    normalized =
      normalized.substring(0, lastPoint).replace(/\./g, "") +
      "." +
      normalized.substring(lastPoint + 1);
  } else {
    // Beides vorhanden -> was zuletzt kommt, ist der Dezimaltrenner
    if (lastComma > lastPoint) {
      // Komma ist Dezimaltrenner (DE)
      normalized = normalized.replace(/\./g, ""); // Tausender-Punkte weg
      const newComma = normalized.lastIndexOf(",");
      normalized =
        normalized.substring(0, newComma).replace(/,/g, "") +
        "." +
        normalized.substring(newComma + 1);
    } else {
      // Punkt ist Dezimaltrenner (EN)
      normalized = normalized.replace(/,/g, ""); // Tausender-Kommas weg
      const newPoint = normalized.lastIndexOf(".");
      normalized =
        normalized.substring(0, newPoint).replace(/\./g, "") +
        "." +
        normalized.substring(newPoint + 1);
    }
  }

  const value = Number.parseFloat(normalized);
  if (Number.isNaN(value)) {
    throw new Error(`Ungültiger Betrag: "${input}"`);
  }
  return value;
}

/** Nur Dreiergruppen: „1.234“ oder „1.234.567“. Eine führende Null spricht für Nachkommastellen. */
const GROUPED = { de: /^[+-]?[1-9]\d{0,2}(\.\d{3})+$/, en: /^[+-]?[1-9]\d{0,2}(,\d{3})+$/ };

/** Zahl in bekannter Schreibweise. „1.234“ sind im Deutschen gut tausend, im Englischen gut eins. */
export function parseNumberIn(input: string, format: "de" | "en"): number {
  const text = input.trim().replace(/[€$\s]/g, "");
  return GROUPED[format].test(text) ? Number(text.replace(/[.,]/g, "")) : parseDecimalString(text);
}

/** Zahl aus einem Eingabefeld, in der Schreibweise der eingestellten Sprache. */
export function parseTypedNumber(input: string): number {
  return parseNumberIn(input, i18n.language === "en" ? "en" : "de");
}

/** Betrag aus einem Eingabefeld in Cent. Wirft, wenn keine Zahl erkennbar ist. */
export function parseAmountToCents(input: string): number {
  return Math.round(parseTypedNumber(input) * 100);
}

/** Wie `parseAmountToCents`, für Felder, die beim Tippen leer oder unvollständig sein dürfen. */
export function parseAmountToCentsOrZero(input: string): number {
  try {
    return parseAmountToCents(input);
  } catch {
    return 0;
  }
}

/** Wie `parseAmountToCents`, liefert aber `NaN`, wenn keine Zahl erkennbar ist. */
export function parseAmountOrNaN(input: string): number {
  try {
    return parseAmountToCents(input);
  } catch {
    return Number.NaN;
  }
}

/** Betrag aus einer Datei, deren Schreibweise bekannt ist. */
export function parseAmountWithFormat(input: string, format: "de" | "en"): number {
  return Math.round(parseNumberIn(input, format) * 100);
}

export function addCents(...values: number[]): number {
  return values.reduce((sum, v) => sum + v, 0);
}
