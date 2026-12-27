import data from "./indexData.json";
import { regionOf, type Region } from "./countries";
import { SECTORS, type Sector } from "./sectors";

/**
 * Zusammensetzung der großen Aktienindizes nach Land und Branche. Sie liegt der App bei, Thesarium fragt dafür
 * niemanden. Ein ETF nennt seinen Index im Namen, das gilt auch für Swap-ETFs, die etwas anderes in den Büchern haben.
 *
 * Die Zahlen baut `scripts/build-index-data.mjs` aus den Pflichtmeldungen amerikanischer Fonds auf dieselben
 * Indizes. Die darf jeder weiterverwenden, die Listen der europäischen Anbieter nicht (ADR-014).
 */

export const INDEXES = {
  msci_world: "MSCI World",
  msci_acwi: "MSCI ACWI",
  ftse_global: "FTSE Global All Cap",
  msci_em: "MSCI Emerging Markets",
  msci_em_imi: "MSCI Emerging Markets IMI",
  ftse_em: "FTSE Emerging Markets",
  sp500: "S&P 500",
  nasdaq100: "Nasdaq-100",
  dow_jones: "Dow Jones Industrial Average",
  russell2000: "Russell 2000",
  msci_europe: "MSCI Europe IMI",
  msci_emu: "MSCI EMU",
  euro_stoxx_50: "EURO STOXX 50",
  dax: "MSCI Germany",
  japan: "MSCI Japan",
  pacific: "MSCI Pacific ex Japan",
  china: "MSCI China",
  india: "MSCI India",
} as const;
export type IndexKey = keyof typeof INDEXES;

export const isIndexKey = (key: string | null): key is IndexKey => key !== null && key in INDEXES;

/** Ein ganzer Index oder ein Ausschnitt daraus, etwa „MSCI World Information Technology“. */
export interface IndexMatch {
  /** Fehlt, wenn nur das Land feststeht, etwa bei einem MSCI Korea */
  key?: IndexKey;
  country?: string;
  sector?: Sector;
  without?: string;
  only?: Region;
}

/** Je Land die Gewichte in der Reihenfolge von `SECTORS`, dahinter „Branche unbekannt“. Einheit: Hunderttausendstel. */
interface IndexData {
  asOf: string;
  weights: Record<string, number[]>;
}
const DATA = data as Record<string, IndexData>;

/** Stand der Zahlen, null wenn zu diesem Index keine vorliegen. */
export const indexDate = (key: IndexKey): string | null => DATA[key]?.asOf ?? null;

/** Diese ETFs weichen bewusst von ihrem Index ab. Nur das Land steht dann noch fest, wenn es eines gibt. */
const VARIANT =
  /\b(ESG|SRI|SCREENED|SCORED|PARIS|CLIMATE|PAB|CTB|CLEAN|SUSTAINAB\w*|LOW CARBON|SOCIAL\w*|LEADERS|ISLAMIC|SHARIAH?|VALUE|MOMENTUM|QUALITY|MIN(IMUM)? VOL\w*|LOW VOL\w*|MULTI-?FACTOR|FACTOR|EQUAL WEIGHT\w*|SMALL[- ]?CAPS?|MID[- ]?CAPS?|SMALL|MID|GROWTH|DIVIDENDS?|HIGH YIELD|INCOME|COVERED CALL|BUY-?WRITE|BUFFER|CAPPED|TOP \d+|ENHANCED|ACTIVE|LEVERAGED?|[23]X|DAILY|SHORT|INVERSE|ULTRA\w*|TARGETED EXCLUSIONS|TRAVEL|LEISURE|RETAIL|HOUSEHOLD|CONSUMER PRODUCTS)\b/;

const SECTOR_WORDS: [RegExp, Sector][] = [
  [/\b(INFORMATION )?TECHNOLOGY\b|\bSEMICONDUCTORS?\b/, "technology"],
  [/\bFINANCIALS?\b|\bFINANCIAL SERVICES\b|\bBANKS?\b|\bINSURANCE\b/, "financials"],
  [/\bHEALTH ?CARE\b|\bBIOTECH\w*/, "health"],
  [/\bINDUSTRIALS\b|\bINDUSTRIAL GOODS\b|\bCONSTRUCTION\b/, "industrials"],
  [/\bCONSUMER DISCRETIONARY\b|\bAUTOMOBILES?\b/, "consumer_cyclical"],
  [/\bCOMMUNICATION\b|\bTELECOM\w*|\bMEDIA\b/, "communication"],
  [/\bCONSUMER STAPLES\b|\bFOOD & BEVERAGE\b/, "consumer_defensive"],
  [/\bENERGY\b|\bOIL & GAS\b/, "energy"],
  [/\bMATERIALS\b|\bBASIC RESOURCES\b|\bCHEMICALS\b/, "materials"],
  [/\bUTILITIES\b/, "utilities"],
  [/\bREAL ESTATE\b|\bREITS?\b|\bPROPERTY\b/, "real_estate"],
];

const EM = "(?:EMERGING(?: MARKETS?)?|EM)";
/** „ex China“: Nur diese Ausnahmen lassen sich aus einem mitgelieferten Index herausrechnen. */
const EXCEPT_RULES: [RegExp, IndexMatch][] = [
  [/MSCI WORLD EX[- ]?USA?\b/, { key: "msci_world", without: "US" }],
  [new RegExp(`MSCI ${EM} EX[- ]?CHINA\\b`), { key: "msci_em", without: "CN" }],
  [new RegExp(`FTSE ${EM} EX[- ]?CHINA\\b`), { key: "ftse_em", without: "CN" }],
  [/MSCI PACIFIC EX[- ]?JAPAN\b/, { key: "pacific" }],
];
const EXCEPT = /\bEX[- ]\w+/g;
/** Die erste Regel, die passt, gilt. Speziellere stehen deshalb vor allgemeineren. */
const RULES: [RegExp, IndexMatch][] = [
  [/MSCI WORLD\b|FTSE DEVELOPED WORLD|SOLACTIVE GBS DEVELOPED MARKETS/, { key: "msci_world" }],
  [/MSCI (AC WORLD|ACWI|ALL COUNTRY WORLD)\b|\bACWI\b/, { key: "msci_acwi" }],
  [/FTSE ALL[- ]?WORLD\b|FTSE GLOBAL ALL[- ]?CAP/, { key: "ftse_global" }],
  [new RegExp(`MSCI ${EM} (ASIA|LATIN|EUROPE|EASTERN)`), {}],
  [new RegExp(`MSCI ${EM} IMI`), { key: "msci_em_imi" }],
  [new RegExp(`MSCI ${EM}\\b`), { key: "msci_em" }],
  [/FTSE EMERGING/, { key: "ftse_em" }],
  [/S&P ?500\b/, { key: "sp500", country: "US" }],
  [/NASDAQ[- ]?100\b/, { key: "nasdaq100" }],
  [/DOW JONES INDUSTRIAL|\bDJIA\b/, { key: "dow_jones", country: "US" }],
  [/RUSSELL 2000\b/, { key: "russell2000", country: "US" }],
  [/MSCI USA\b/, { key: "sp500", country: "US" }],
  [/(MSCI|FTSE) NORTH AMERICA/, { key: "msci_world", only: "north_america" }],
  [/MSCI EUROPE\b|STOXX EUROPE 600|STOXX 600|FTSE DEVELOPED EUROPE\b/, { key: "msci_europe" }],
  [/EURO ?STOXX 50\b/, { key: "euro_stoxx_50" }],
  [/MSCI EMU\b|EURO ?STOXX\b(?! \w*(SELECT|BANK))/, { key: "msci_emu" }],
  [/\b(MDAX|TECDAX|SDAX|DIVDAX)\b/, { country: "DE" }],
  [/\bDAX\b|MSCI GERMANY/, { key: "dax", country: "DE" }],
  [/MSCI JAPAN\b|TOPIX|NIKKEI|FTSE JAPAN\b/, { key: "japan", country: "JP" }],
  [/MSCI CHINA\b(?! (A|TECH))/, { key: "china", country: "CN" }],
  [/\bCHINA\b|CSI ?300/, { country: "CN" }],
  [/MSCI INDIA\b/, { key: "india", country: "IN" }],
  [/\bINDIA\b|NIFTY 50/, { country: "IN" }],
  [/(MSCI|FTSE) UK\b|FTSE (100|250)\b/, { country: "GB" }],
  [/MSCI FRANCE\b|\bCAC ?40\b/, { country: "FR" }],
  [/\bSMI\b|\bSLI\b|MSCI SWITZERLAND/, { country: "CH" }],
  [/\bATX\b/, { country: "AT" }],
  [/FTSE MIB\b/, { country: "IT" }],
  [/IBEX 35/, { country: "ES" }],
  [/\bAEX\b/, { country: "NL" }],
  [/(MSCI|FTSE) (SOUTH )?KOREA/, { country: "KR" }],
  [/(MSCI|FTSE) TAIWAN/, { country: "TW" }],
  [/(MSCI|FTSE) BRAZIL/, { country: "BR" }],
  [/MSCI CANADA|S&P\/TSX/, { country: "CA" }],
  [/MSCI AUSTRALIA/, { country: "AU" }],
  [/MSCI MEXICO/, { country: "MX" }],
  [/MSCI POLAND|\bWIG20\b/, { country: "PL" }],
  [/MSCI TURKEY/, { country: "TR" }],
  [/MSCI SOUTH AFRICA/, { country: "ZA" }],
  [/MSCI SAUDI ARABIA/, { country: "SA" }],
  [/VIETNAM/, { country: "VN" }],
];

/** Erkennt den Index am Namen eines Fonds. null, wenn nichts Sicheres drinsteht. */
export function matchIndex(name: string): IndexMatch | null {
  const text = name.toUpperCase().replace(/®|™/g, "").replace(/\s+/g, " ");
  const exact = EXCEPT_RULES.find(([pattern]) => pattern.test(text));
  // Was ausgenommen ist, darf nicht als Treffer zählen: „Emerging ex China“ ist gerade kein China-Fonds.
  const rest = text.replace(EXCEPT, " ");
  const rule = exact ?? RULES.find(([pattern]) => pattern.test(rest));
  const sector = SECTOR_WORDS.find(([pattern]) => pattern.test(text))?.[1];
  const base = rule?.[1];
  // Ohne bekannten Index ist „Technology“ im Namen noch kein Beleg, dass nur Technologie drin ist.
  if (!base || (!base.key && !base.country)) return null;
  if (!VARIANT.test(text) && (exact || rest === text)) return sector ? { ...base, sector } : base;
  if (!base.country && !sector) return null;
  return { country: base.country, sector };
}

/** Der passende Ausschnitt des Index als Tabelle Land × Branche, auf 1 hochgerechnet. */
function selection(match: IndexMatch): { country: string; sector: number; weight: number }[] {
  const weights = match.key ? DATA[match.key]?.weights : undefined;
  if (!weights) return [];
  const column = match.sector ? SECTORS.indexOf(match.sector) : -1;
  const cells = Object.entries(weights)
    .filter(([country]) => country !== match.without && (!match.only || regionOf(country) === match.only))
    .flatMap(([country, row]) => row.map((weight, sector) => ({ country, sector, weight })))
    .filter((cell) => cell.weight > 0 && (column === -1 || cell.sector === column));
  const total = cells.reduce((sum, cell) => sum + cell.weight, 0);
  return cells.map((cell) => ({ ...cell, weight: cell.weight / total }));
}

function sumBy(cells: ReturnType<typeof selection>, key: (cell: (typeof cells)[number]) => string | undefined): Record<string, number> {
  const sums: Record<string, number> = {};
  for (const cell of cells) {
    const name = key(cell);
    if (name) sums[name] = (sums[name] ?? 0) + cell.weight;
  }
  return sums;
}

export const countriesOf = (match: IndexMatch): Record<string, number> => (match.country ? { [match.country]: 1 } : sumBy(selection(match), (cell) => cell.country));

export const sectorsOf = (match: IndexMatch): Record<string, number> => (match.sector ? { [match.sector]: 1 } : sumBy(selection(match), (cell) => SECTORS[cell.sector]));
