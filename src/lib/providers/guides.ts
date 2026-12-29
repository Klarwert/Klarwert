import type { SyncProviderId } from "@/db/types";

/**
 * Anleitungen: So kommt man bei jedem Anbieter an die Datei für den Import.
 *
 * Ein Anbieter ist ein Eintrag in `PROVIDERS`. Texte stehen hier statt in den Sprachdateien, damit
 * beide Sprachen und die Fakten zusammenbleiben. Beschriftungen aus dem Online-Banking bleiben auch
 * im Englischen deutsch, denn so stehen sie auf der Seite. Stand der Wege: Dezember 2026.
 */

/** [Deutsch, Englisch] */
export type Text = readonly [string, string];

export type ProviderGroup = "bank" | "card" | "broker" | "crypto" | "app";

export interface Provider {
  id: string;
  name: string;
  group: ProviderGroup;
  /** Was Thesarium daraus einliest. „none“ = Es gibt keine lesbare Datei, nur Eintragen von Hand. */
  file: "account" | "depot" | "none";
  steps: Text[];
  note?: Text;
  /** Andere Namen, unter denen jemand sucht */
  aliases?: string;
  /** Automatischer Abruf möglich */
  connect?: { provider: SyncProviderId; bankName: string | null };
  /** Direkt über FinTS erreichbar: das Kürzel aus `src-tauri/src/fints/banks.json`, `"any"` für alle Banken darin */
  fints?: string;
  /** Jemand hat FinTS mit einem echten Konto bei dieser Bank ausprobiert. Erst dann empfiehlt Thesarium es (`ways.ts`). */
  fintsProven?: boolean;
  /** Der Aufbau der Datei ist nicht belegt, die Spaltenerkennung könnte nachfragen. */
  unproven?: boolean;
  popular?: boolean;
}

const LOGIN: Text = ["Melde dich im Browser beim Online-Banking an, nicht in der App.", "Sign in to online banking in your browser, not in the app."];
const SAVE: Text = ["Wähle CSV und speichere die Datei.", "Choose CSV and save the file."];
const PERIOD: Text = ["Stelle den Zeitraum so weit wie möglich ein.", "Set the period as far back as possible."];

/** Für Banken, bei denen nur bekannt ist, dass es einen Export gibt. */
const SEARCH_EXPORT: Text[] = [
  LOGIN,
  ["Öffne die Umsätze deines Kontos und suche nach „Export“, „Download“ oder „CSV“.", "Open your transactions (“Umsätze”) and look for “Export”, “Download” or “CSV”."],
  ["Wähle den längsten Zeitraum und als Format CSV.", "Choose the longest period and CSV as the format."],
];
const PATH_UNKNOWN: Text = ["Den genauen Weg kennen wir bei dieser Bank noch nicht.", "We do not know the exact path at this bank yet."];

const PDF_ONLY: Text = ["Hier gibt es die Umsätze nur als PDF, und das kann Thesarium nicht zuverlässig lesen.", "Transactions are only available as PDF here, which Thesarium cannot read reliably."];
const NO_FILE: Text = ["Einen Export, den Thesarium lesen kann, bietet dieser Anbieter nicht an.", "This provider does not offer an export Thesarium can read."];

const VOLKSBANK: Text[] = [
  LOGIN,
  ["Öffne unter „Banking & Verträge“ dein Konto und klicke bei „Umsätze“ auf „Export“.", "Under “Banking & Verträge”, open your account and click “Export” next to “Umsätze”."],
  ["Wähle „CSV“ und den Zeitraum, dann „Exportieren“.", "Choose “CSV” and the period, then “Exportieren”."],
];
const DEUTSCHE_BANK: Text[] = [
  LOGIN,
  ["Öffne dein Konto in der „Finanzübersicht“ und klicke rechts oben auf die drei Punkte.", "Open your account in the “Finanzübersicht” and click the three dots at the top right."],
  ["Wähle „Als CSV exportieren“, stelle den Zeitraum ein und klicke auf „Erstellen“.", "Choose “Als CSV exportieren”, set the period and click “Erstellen”."],
];
const FLEX_QUERY: Text[] = [
  ["Öffne im Browser „Performance & Berichte“ und dort „Flex-Queries“.", "In the browser, open “Performance & Reports”, then “Flex Queries”."],
  ["Lege mit „+“ eine Abfrage an und wähle „Trades“ mit allen Feldern, als Format CSV.", "Create a query with “+” and choose “Trades” with all fields, format CSV."],
  ["Führe die Abfrage aus und speichere die Datei. Pro Abfrage gehen höchstens 365 Tage.", "Run the query and save the file. One query covers at most 365 days."],
];
const EURO_ONLY: Text = ["Käufe in anderen Währungen als Euro lässt Thesarium aus und zeigt sie dir vor dem Import.", "Thesarium leaves out purchases in currencies other than euro and shows them before the import."];

export const PROVIDERS: Provider[] = [
  // Banken
  {
    id: "dkb", name: "DKB", group: "bank", file: "account", fints: "dkb", popular: true, aliases: "Deutsche Kreditbank",
    connect: { provider: "enable_banking", bankName: "DKB" },
    steps: [LOGIN, ["Öffne das Konto und stelle über den Filter den Zeitraum ein.", "Open the account and set the period using the filter."], ["Klicke oben rechts auf „Exportieren“ und wähle CSV.", "Click “Exportieren” at the top right and choose CSV."]],
    note: ["Kreditkarten exportierst du einzeln.", "Export credit cards separately."],
  },
  {
    id: "c24", name: "C24", group: "bank", file: "account", popular: true, aliases: "Check24",
    connect: { provider: "enable_banking", bankName: "C24" },
    steps: [LOGIN, ["Öffne „Transaktionen“ und klicke auf das Export-Symbol neben dem Filter.", "Open “Transaktionen” and click the export icon next to the filter."], ["Wähle den Zeitraum und CSV.", "Choose the period and CSV."]],
    note: ["Mehrere Pockets in einer Datei teilt Thesarium auf einzelne Konten auf.", "If a file contains several pockets, Thesarium splits them into separate accounts."],
  },
  {
    id: "comdirect", name: "comdirect", group: "bank", file: "account", fints: "comdirect", fintsProven: true, popular: true,
    connect: { provider: "comdirect", bankName: null },
    steps: [LOGIN, ["Öffne „Konto & Karte“, dann „Umsätze“. Wähle den Zeitraum und klicke auf „Anzeigen“.", "Open “Konto & Karte”, then “Umsätze”. Choose the period and click “Anzeigen”."], ["Klicke ganz unten auf „Export als csv“.", "Click “Export als csv” at the bottom."]],
    note: ["Der Export reicht höchstens 540 Tage zurück.", "The export goes back 540 days at most."],
  },
  {
    id: "sparkasse", name: "Sparkasse", group: "bank", file: "account", fints: "sparkasse", popular: true,
    steps: [LOGIN, ["Öffne die Umsätze des Kontos und stelle über „Filtern“ den Zeitraum ein.", "Open the account’s transactions and set the period using “Filtern”."], ["Klicke auf „Exportieren“ und wähle „Excel (CSV-CAMT)“, nicht MT940.", "Click “Exportieren” and choose “Excel (CSV-CAMT)”, not MT940."]],
    note: ["Wie weit die Umsätze zurückreichen, ist je Sparkasse verschieden. Für ältere kann eine TAN nötig sein.", "How far back the transactions go differs between Sparkassen. Older ones may need a TAN."],
  },
  {
    id: "volksbank", name: "Volksbank / Raiffeisenbank", group: "bank", file: "account", fints: "volksbank", popular: true, aliases: "VR Bank Genossenschaftsbank",
    steps: VOLKSBANK, note: ["Für mehr als 90 Tage brauchst du eine TAN.", "You need a TAN for more than 90 days."],
  },
  {
    id: "ing", name: "ING", group: "bank", file: "account", fints: "ing", popular: true, aliases: "ING-DiBa Diba",
    steps: [LOGIN, ["Öffne das Konto und stelle den Zeitraum ein.", "Open the account and set the period."], ["Klicke am Ende der Seite auf „Exportieren“.", "Click “Exportieren” at the bottom of the page."]],
    note: ["Es gibt die Umsätze der letzten 390 Tage.", "Transactions from the last 390 days are available."],
  },
  {
    id: "commerzbank", name: "Commerzbank", group: "bank", file: "account", fints: "commerzbank",
    steps: [LOGIN, ["Öffne das Konto und klicke rechts über den Umsätzen auf „PDF/CSV“.", "Open the account and click “PDF/CSV” above the transactions on the right."], ["Wähle „Umsätze exportieren“, den Zeitraum und das Format CSV.", "Choose “Umsätze exportieren”, the period and the CSV format."]],
    note: ["Es gibt die Umsätze der letzten 24 Monate.", "Transactions from the last 24 months are available."],
  },
  { id: "deutsche-bank", name: "Deutsche Bank", group: "bank", file: "account", fints: "deutsche-bank", steps: DEUTSCHE_BANK },
  { id: "postbank", name: "Postbank", group: "bank", file: "account", fints: "postbank", steps: DEUTSCHE_BANK },
  { id: "norisbank", name: "norisbank", group: "bank", file: "account", fints: "norisbank", steps: DEUTSCHE_BANK },
  {
    id: "n26", name: "N26", group: "bank", file: "account",
    steps: [["Melde dich im Browser unter app.n26.com an. Die App gibt nur PDF aus.", "Sign in at app.n26.com in your browser. The app only offers PDF."], ["Wähle das Konto oder den Space und öffne „Downloads“.", "Choose the account or space and open “Downloads”."], ["Stelle unter „Kontoaktivität“ den Zeitraum ein, wähle CSV und klicke auf „Herunterladen“.", "Under “Kontoaktivität”, set the period, choose CSV and click “Herunterladen”."]],
  },
  {
    id: "consorsbank", name: "Consorsbank", group: "bank", file: "account", fints: "consorsbank", aliases: "Cortal Consors BNP Paribas",
    steps: [LOGIN, ["Öffne beim Konto die „Umsätze“ und stelle den Zeitraum ein.", "Open “Umsätze” for the account and set the period."], ["Wähle unter der Liste das Format CSV und speichere die Datei.", "Choose the CSV format below the list and save the file."]],
  },
  { id: "gls", name: "GLS Bank", group: "bank", file: "account", fints: "gls", steps: VOLKSBANK, note: ["Für mehr als 90 Tage brauchst du eine TAN.", "You need a TAN for more than 90 days."] },
  {
    id: "targobank", name: "Targobank", group: "bank", file: "account", fints: "targobank", unproven: true,
    steps: [LOGIN, ["Öffne „Konten“, dann „Übersicht“, und klicke auf „Download der Umsätze“.", "Open “Konten”, then “Übersicht”, and click “Download der Umsätze”."], ["Speichere die Excel-Datei.", "Save the Excel file."]],
  },
  {
    id: "revolut", name: "Revolut", group: "bank", file: "account",
    steps: [["Öffne in der App auf „Home“ die Konten und wähle Euro.", "In the app, open your accounts on “Home” and choose euro."], ["Tippe auf „Mehr“, dann „Kontoauszug“.", "Tap “More”, then “Statement”."], ["Wähle den Zeitraum und „Excel“, dann „Generieren“, und schicke die Datei an diesen Rechner.", "Choose the period and “Excel”, then “Generate”, and send the file to this computer."]],
  },
  {
    id: "bunq", name: "bunq", group: "bank", file: "account",
    steps: [["Öffne in der App „Profile“, „Accounting“, „Export Statement“.", "In the app, open “Profile”, “Accounting”, “Export Statement”."], ["Wähle Konto, Zeitraum und CSV und tippe auf „Export Statement“.", "Choose the account, period and CSV and tap “Export Statement”."]],
  },
  {
    id: "tomorrow", name: "Tomorrow", group: "bank", file: "account", unproven: true,
    steps: [["Tippe in der App auf das Profil-Symbol und öffne „Rechtliche Dokumente“, dann „Kontoauszüge“.", "In the app, tap the profile icon and open “Rechtliche Dokumente”, then “Kontoauszüge”."], ["Wähle einen eigenen Zeitraum und CSV.", "Choose a custom period and CSV."]],
  },
  {
    id: "wise", name: "Wise", group: "bank", file: "account", unproven: true, aliases: "TransferWise",
    steps: [["Klicke oben auf deine Initialen und öffne „Auszüge und Berichte“, dann „Kontoauszüge“.", "Click your initials at the top and open “Statements and reports”, then “Statements”."], ["Erstelle einen Auszug für Euro als CSV. Ein Auszug umfasst höchstens 365 Tage.", "Create a euro statement as CSV. One statement covers at most 365 days."]],
  },
  { id: "hypovereinsbank", name: "HypoVereinsbank", group: "bank", file: "account", fints: "hypovereinsbank", aliases: "HVB UniCredit", steps: SEARCH_EXPORT, note: PATH_UNKNOWN, unproven: true },
  { id: "1822direkt", name: "1822direkt", group: "bank", file: "account", fints: "1822direkt", steps: SEARCH_EXPORT, note: PATH_UNKNOWN, unproven: true },
  { id: "sparda", name: "Sparda-Bank", group: "bank", file: "account", fints: "sparda", steps: SEARCH_EXPORT, note: PATH_UNKNOWN },
  { id: "psd", name: "PSD Bank", group: "bank", file: "account", fints: "psd", steps: SEARCH_EXPORT, note: PATH_UNKNOWN, unproven: true },
  { id: "vivid", name: "Vivid", group: "bank", file: "account", steps: SEARCH_EXPORT, note: PATH_UNKNOWN },
  { id: "openbank", name: "Openbank (früher Santander)", group: "bank", file: "none", aliases: "Santander", steps: [PDF_ONLY] },
  { id: "bank-of-scotland", name: "Bank of Scotland", group: "bank", file: "none", steps: [PDF_ONLY] },
  { id: "other-bank", name: "Andere Bank", group: "bank", file: "account", fints: "any", steps: SEARCH_EXPORT, aliases: "sonstige other" },

  // Karten und Bezahldienste
  {
    id: "paypal", name: "PayPal", group: "card", file: "account",
    steps: [["Melde dich im Browser an und öffne „Aktivitäten“.", "Sign in in your browser and open “Activity”."], ["Klicke auf das Download-Symbol und wähle „Benutzerdefiniert“.", "Click the download icon and choose “Custom”."], ["Wähle Aktivitätsbericht, Zeitraum und CSV. Ist der Bericht fertig, klicke auf „Herunterladen“.", "Choose the activity report, period and CSV. Once the report is ready, click “Download”."]],
    note: [
      "Bucht PayPal von deinem Bankkonto ab, trägt Thesarium mit dem Bericht bei diesen Buchungen den Laden nach. Sonst wird PayPal ein eigenes Konto. Ein Bericht umfasst höchstens 12 Monate, zurück geht es bis zu 7 Jahre.",
      "If PayPal debits your bank account, Thesarium uses the report to add the shop to those transactions. Otherwise PayPal becomes an account of its own. One report covers at most 12 months, going back up to 7 years.",
    ],
  },
  {
    id: "amex", name: "American Express", group: "card", file: "account", aliases: "Amex Payback",
    steps: [["Melde dich im Browser beim Online-Kartenkonto an.", "Sign in to your card account in the browser."], ["Öffne die aktuellen Transaktionen oder einen früheren Abrechnungszeitraum.", "Open the current transactions or an earlier billing period."], ["Klicke auf „Transaktionen herunterladen“ und wähle CSV.", "Click “Transaktionen herunterladen” and choose CSV."]],
  },
  { id: "easybank", name: "easybank (früher Barclays)", group: "card", file: "account", aliases: "Barclaycard Barclays", steps: SEARCH_EXPORT, note: PATH_UNKNOWN, unproven: true },
  { id: "advanzia", name: "Advanzia (Gebührenfrei Mastercard Gold)", group: "card", file: "none", steps: [PDF_ONLY] },
  { id: "klarna", name: "Klarna", group: "card", file: "none", steps: [PDF_ONLY] },

  // Broker und Depots
  {
    id: "trade-republic", name: "Trade Republic", group: "broker", file: "depot", popular: true, aliases: "TR",
    steps: [["Tippe in der App auf dein Profil, dann „Kontoauszüge“ und „Transaktionsexport“.", "In the app, tap your profile, then “Kontoauszüge” and “Transaktionsexport”."], ["Tippe auf „Teilen“, wähle den gesamten Zeitraum und dann „Erstellen“.", "Tap “Teilen”, choose the entire period, then “Erstellen”."], ["Schicke die CSV-Datei an diesen Rechner.", "Send the CSV file to this computer."]],
    note: ["Die Datei enthält Konto und Depot. Fehlt der Menüpunkt, aktualisiere die App.", "The file contains both account and portfolio. If the menu item is missing, update the app."],
  },
  {
    id: "scalable", name: "Scalable Capital", group: "broker", file: "depot", popular: true,
    connect: { provider: "scalable", bankName: null },
    steps: [["Melde dich im Browser an, öffne den Broker und dort „Transaktionen“.", "Sign in in your browser, open the broker and then “Transaktionen”."], ["Klicke auf „CSV exportieren“.", "Click “CSV exportieren”."]],
    note: ["Laut Scalable gibt es den CSV-Export nur mit PRIME+. Der automatische Abruf geht auch ohne.", "According to Scalable, the CSV export needs PRIME+. The automatic connection works without it."],
  },
  {
    id: "comdirect-depot", name: "comdirect Depot", group: "broker", file: "depot", fints: "comdirect",
    connect: { provider: "comdirect", bankName: null },
    steps: [LOGIN, ["Öffne die „Umsätze“ und wähle statt des Kontos dein Depot und den Zeitraum, dann „Anzeigen“.", "Open “Umsätze” and choose your portfolio instead of the account, set the period, then “Anzeigen”."], ["Klicke ganz unten auf „Export als csv“.", "Click “Export als csv” at the bottom."]],
    note: ["Die Datei reicht höchstens 540 Tage zurück. Gebühren, Steuern und Dividenden fehlen darin.", "The file goes back 540 days at most and does not include fees, taxes or dividends."],
  },
  {
    id: "flatex", name: "flatex", group: "broker", file: "depot",
    steps: [["Öffne im Browser in flatex classic „Konto & Depot“, dann „Depotumsätze“.", "In flatex classic in the browser, open “Konto & Depot”, then “Depotumsätze”."], ["Wähle den Zeitraum und klicke auf „Übernehmen“.", "Choose the period and click “Übernehmen”."], ["Klicke rechts auf die drei Punkte und wähle „Export CSV“.", "Click the three dots on the right and choose “Export CSV”."]],
    note: ["Dividenden stehen nicht in dieser Datei.", "This file does not include dividends."],
  },
  {
    id: "finanzen-zero", name: "Finanzen invest (früher finanzen.net zero)", group: "broker", file: "depot", aliases: "finanzen.net ZERO gettex",
    steps: [["Melde dich im Browser an und öffne dein Depot.", "Sign in in your browser and open your portfolio."], ["Gehe nach unten zur Liste der Orders und klicke dort rechts oben auf das Download-Symbol.", "Scroll down to the list of orders and click the download icon at its top right."]],
    note: ["Die Datei enthält nur Orders, keine Steuern und Dividenden.", "The file only contains orders, no taxes or dividends."],
  },
  {
    id: "degiro", name: "DEGIRO", group: "broker", file: "depot",
    steps: [["Öffne im Browser oder in der App die „Inbox“, dann „Transaktionen“.", "Open the “Inbox” in the browser or app, then “Transactions”."], ["Ändere den Zeitraum, voreingestellt ist nur ein Monat.", "Change the period; only one month is preset."], ["Klicke auf „Export“ und wähle CSV.", "Click “Export” and choose CSV."]],
    note: ["Dividenden stehen nicht in dieser Datei.", "This file does not include dividends."],
  },
  {
    id: "smartbroker", name: "Smartbroker+", group: "broker", file: "depot", unproven: true,
    steps: [["Melde dich im Browser an und wähle das Depot.", "Sign in in your browser and choose the portfolio."], ["Klicke oben rechts auf „Exportieren“ und speichere die Datei.", "Click “Exportieren” at the top right and save the file."]],
  },
  { id: "ibkr", name: "Interactive Brokers", group: "broker", file: "depot", aliases: "IBKR", steps: FLEX_QUERY, note: EURO_ONLY },
  { id: "lynx", name: "LYNX", group: "broker", file: "depot", steps: FLEX_QUERY, note: EURO_ONLY },
  {
    id: "deutsche-bank-depot", name: "Deutsche Bank Depot / maxblue", group: "broker", file: "depot", unproven: true,
    steps: [LOGIN, ["Öffne in der „Finanzübersicht“ das Depot, dann „Umsätze“, und stelle den Zeitraum ein.", "In the “Finanzübersicht”, open the portfolio, then “Umsätze”, and set the period."], ["Klicke auf die drei Punkte neben „Neue Order“ und wähle „Als CSV exportieren“.", "Click the three dots next to “Neue Order” and choose “Als CSV exportieren”."]],
  },
  {
    id: "commerzbank-depot", name: "Commerzbank Depot", group: "broker", file: "depot", unproven: true,
    steps: [LOGIN, ["Öffne die Wertpapierumsätze und wähle Depot und Zeitraum.", "Open the securities transactions and choose the portfolio and period."], ["Klicke auf das Symbol „CSV“.", "Click the “CSV” icon."]],
  },
  {
    id: "union-investment", name: "Union Investment (UnionDepot)", group: "broker", file: "depot", unproven: true,
    steps: [["Öffne im Browser das „UnionDepot“, auch über deine Bank möglich, und dort „Umsätze“.", "Open the “UnionDepot” in your browser, also possible via your bank, then “Umsätze”."], PERIOD, SAVE],
  },
  {
    id: "deka", name: "Deka-Depot", group: "broker", file: "depot", unproven: true, aliases: "DekaBank Sparkasse",
    steps: [["Melde dich im Browser im Deka-Depot an und öffne „Depotumsätze“.", "Sign in to the Deka portfolio in your browser and open “Depotumsätze”."], ["Klicke auf „Exportieren“ und wähle CSV.", "Click “Exportieren” and choose CSV."]],
  },
  { id: "ing-depot", name: "ING Depot", group: "broker", file: "none", fints: "ing", aliases: "ING-DiBa Diba", steps: [PDF_ONLY] },
  { id: "dkb-depot", name: "DKB Depot", group: "broker", file: "none", fints: "dkb", steps: [PDF_ONLY] },
  { id: "consorsbank-depot", name: "Consorsbank Depot", group: "broker", file: "none", fints: "consorsbank", steps: [PDF_ONLY] },
  { id: "sparkasse-depot", name: "Sparkasse Depot / S Broker", group: "broker", file: "none", fints: "sparkasse", steps: [PDF_ONLY] },
  { id: "volksbank-depot", name: "Volksbank Depot", group: "broker", file: "none", fints: "volksbank", aliases: "Raiffeisenbank VR Bank", steps: [PDF_ONLY] },
  { id: "postbank-depot", name: "Postbank Depot", group: "broker", file: "none", steps: [PDF_ONLY] },
  { id: "justtrade", name: "justTRADE", group: "broker", file: "none", steps: [PDF_ONLY] },
  { id: "baader", name: "Baader Bank", group: "broker", file: "none", steps: [PDF_ONLY] },
  { id: "quirion", name: "quirion", group: "broker", file: "none", steps: [PDF_ONLY] },
  { id: "growney", name: "growney", group: "broker", file: "none", steps: [PDF_ONLY] },
  { id: "oskar", name: "OSKAR", group: "broker", file: "none", steps: [PDF_ONLY] },
  { id: "raisin", name: "Raisin / WeltSparen", group: "broker", file: "none", steps: [PDF_ONLY] },
  { id: "etoro", name: "eToro", group: "broker", file: "none", steps: [["Den Kontoauszug von eToro kann Thesarium noch nicht lesen.", "Thesarium cannot read the eToro account statement yet."]] },
  {
    id: "other-broker", name: "Anderer Broker", group: "broker", file: "depot", unproven: true, aliases: "sonstige other",
    steps: [["Suche im Browser bei deinem Depot nach „Umsätze“, „Orders“ oder „Transaktionen“.", "In your browser, look for “Umsätze”, “Orders” or “Transactions” in your portfolio."], ["Suche dort nach „Export“ oder „CSV“ und wähle den längsten Zeitraum.", "Look for “Export” or “CSV” there and choose the longest period."]],
  },

  // Krypto
  {
    id: "bitpanda", name: "Bitpanda", group: "crypto", file: "depot",
    steps: [["Klicke im Browser auf dein Profilbild und öffne „Transaktionsverlauf“.", "In your browser, click your profile picture and open “Transaktionsverlauf”."], ["Klicke auf „Exportieren“ und wähle CSV.", "Click “Exportieren” and choose CSV."]],
  },
  {
    id: "coinbase", name: "Coinbase", group: "crypto", file: "depot",
    steps: [["Klicke im Browser auf dein Profil und öffne „Berichte“.", "In your browser, click your profile and open “Reports”."], ["Klicke auf „Bericht erstellen“ und wähle CSV.", "Click “Generate report” and choose CSV."]], note: EURO_ONLY,
  },
  {
    id: "bitvavo", name: "Bitvavo", group: "crypto", file: "depot",
    steps: [["Öffne im Browser „Transaction history“ und klicke oben rechts auf „Export“.", "In your browser, open “Transaction history” and click “Export” at the top right."], ["Wähle die ganze Historie und speichere die CSV-Datei.", "Choose the entire history and save the CSV file."]],
  },
  {
    id: "bison", name: "BISON", group: "crypto", file: "depot", unproven: true,
    steps: [["Öffne in der App „Konto“, dann „Reports“.", "In the app, open “Konto”, then “Reports”."], ["Wähle „Transaktionshistorie (CSV)“ und das Jahr. Die Datei kommt per E-Mail.", "Choose “Transaktionshistorie (CSV)” and the year. The file arrives by email."]],
  },
  { id: "kraken", name: "Kraken", group: "crypto", file: "none", steps: [["Den Export von Kraken kann Thesarium noch nicht lesen, weil jeder Handel darin auf zwei Zeilen verteilt ist.", "Thesarium cannot read the Kraken export yet because each trade is split across two rows."]] },
  { id: "binance", name: "Binance", group: "crypto", file: "none", steps: [["Den Export von Binance kann Thesarium noch nicht lesen, weil jeder Handel darin auf mehrere Zeilen verteilt ist.", "Thesarium cannot read the Binance export yet because each trade is split across several rows."]] },

  // Umzug aus anderen Programmen
  {
    id: "portfolio-performance", name: "Portfolio Performance", group: "app", file: "depot", popular: true, aliases: "PP",
    steps: [["Öffne „Datei“, dann „Exportieren“.", "Open “File”, then “Export”."], ["Wähle „Depotumsätze“ und klicke auf „Fertigstellen“.", "Choose the securities account transactions and click “Finish”."], ["Mache dasselbe mit „Kontoumsätze“, dort stehen die Dividenden.", "Do the same with the cash account transactions, which contain the dividends."]],
    note: ["Du kannst alle Dateien auf einmal auswählen.", "You can select all files at once."],
  },
  {
    id: "parqet", name: "Parqet", group: "app", file: "depot",
    steps: [["Öffne im Browser dein Portfolio, dann „Aktivitäten“.", "Open your portfolio in the browser, then “Aktivitäten”."], ["Klicke oben rechts auf „Export als CSV“.", "Click “Export als CSV” at the top right."]],
    note: ["Den Export gibt es bei Parqet nur mit Plus- oder Investor-Abo.", "Parqet only offers the export with a Plus or Investor subscription."],
  },
  {
    id: "finanzfluss-copilot", name: "Finanzfluss Copilot", group: "app", file: "depot", unproven: true,
    steps: [["Öffne im Browser die Investment-Seite und dort die „Buchungen“.", "Open the investment page in your browser, then “Buchungen”."], ["Wähle den Zeitraum, prüfe, dass alle Portfolios ausgewählt sind, und klicke auf „Export CSV“.", "Choose the period, make sure all portfolios are selected and click “Export CSV”."]],
    note: ["Den Export gibt es nur mit Finanzfluss Plus.", "The export requires Finanzfluss Plus."],
  },
  {
    id: "finanzguru", name: "Finanzguru", group: "app", file: "account",
    steps: [["Tippe in der App auf der Startseite oben rechts auf das Benutzer-Symbol.", "In the app, tap the user icon at the top right of the start page."], ["Gehe nach unten zu „Buchungen exportieren“ und speichere die Excel-Datei.", "Scroll down to “Buchungen exportieren” and save the Excel file."]],
    note: ["Den Export gibt es nur mit Finanzguru Plus. Alle Konten stecken in einer Datei, Thesarium teilt sie auf.", "The export requires Finanzguru Plus. All accounts are in one file; Thesarium splits them."],
  },
  { id: "getquin", name: "getquin", group: "app", file: "none", steps: [NO_FILE] },
];

const simplify = (text: string) => text.toLowerCase().replace(/ä/g, "a").replace(/ö/g, "o").replace(/ü/g, "u").replace(/ß/g, "ss").replace(/[^a-z0-9]/g, "");

/** Findet Anbieter nach Namen oder anderem Namen. Was so beginnt, steht oben. */
export function searchProviders(query: string): Provider[] {
  const wanted = simplify(query);
  if (!wanted) return PROVIDERS;
  const rank = (p: Provider) => {
    if (simplify(p.name).startsWith(wanted)) return 0;
    if (simplify(p.name).includes(wanted)) return 1;
    return p.aliases?.split(" ").some((a) => simplify(a).startsWith(wanted)) || simplify(p.aliases ?? "").startsWith(wanted) ? 2 : -1;
  };
  return PROVIDERS.map((p) => ({ p, r: rank(p) }))
    .filter(({ r }) => r !== -1)
    .sort((a, b) => a.r - b.r)
    .map(({ p }) => p);
}
