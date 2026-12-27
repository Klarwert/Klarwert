import type { AssetClass } from "@/db/types";
import { countryOfStock, regionOf, type Region } from "./countries";
import { countriesOf, isIndexKey, matchIndex, sectorsOf, type IndexKey, type IndexMatch } from "./indexData";
import type { ReportPosition } from "./report";
import { isSector, type Sector } from "./sectors";

/**
 * Wie verteilt sich das Depot auf Regionen, Länder und Branchen? Reine Berechnung ohne Datenbank.
 *
 * Woher die Angaben kommen, in dieser Reihenfolge: von Hand eingetragen, der Index hinter einem ETF
 * (steht im Namen, die Zusammensetzung liefert Thesarium mit), bei Aktien die ISIN und die Branche vom
 * Kursanbieter. Was danach offen ist, bleibt sichtbar offen und wird nie geschätzt.
 */

export type ExposureKind = "country" | "sector";
export type ExposureView = "region" | "country" | "sector";

/** Anteile nach Schlüssel, zusammen höchstens 1. Was fehlt, ist unbekannt. */
export type Weights = Record<string, number>;

export type ExposureSource = "manual" | "index" | "stock" | "none" | "not_equity";

export interface Exposure {
  weights: Weights;
  source: ExposureSource;
  /** Bei `index`: woraus die Zahlen stammen. Fehlt, wenn der Name allein schon alles sagt, etwa „MSCI Korea“. */
  index: IndexKey | null;
}

export interface ExposureInput {
  isin: string;
  name: string;
  assetClass: AssetClass;
  /** Branche einer Aktie laut Kursanbieter */
  sector: string | null;
  /** Von Hand gewählter Index */
  indexKey: string | null;
  manual: { kind: ExposureKind; key: string; weight_bp: number }[];
}

/** Anleihen, Gold und Krypto haben weder Branche noch Heimatland, das hier zählen würde. */
const NOT_EQUITY = new Set<AssetClass>(["bond", "crypto", "commodity"]);
const BOND_NAME = /\b(bonds?|anleihen?|treasur(y|ies)|govt|government|gilts?|aggregate|overnight|€str|estr|geldmarkt|money market)\b/i;
const NOT_EQUITY_NAME = /\b(corporate|physical|gold|silver|xetra-gold|bitcoin|ethereum|commodit(y|ies))\b/i;
/** Goldminen und Rohstofffirmen sind trotz des Namens Aktien. */
const EQUITY_NAME = /\b(miners?|mining|producers?|equity)\b/i;

export function exposureOf(input: ExposureInput, kind: ExposureKind): Exposure {
  const manual = input.manual.filter((m) => m.kind === kind);
  if (manual.length > 0) return { weights: Object.fromEntries(manual.map((m) => [m.key, m.weight_bp / 10_000])), source: "manual", index: null };

  const isFund = input.assetClass !== "stock";
  const isBond = NOT_EQUITY.has(input.assetClass) || (isFund && BOND_NAME.test(input.name));
  // Ein Fonds mit chinesischen Anleihen heißt auch nach China, ist aber keiner für Aktien.
  const index: IndexMatch | null = isIndexKey(input.indexKey) ? { key: input.indexKey } : !isFund || isBond ? null : matchIndex(input.name);
  const weights = index && (kind === "country" ? countriesOf(index) : sectorsOf(index));
  if (index && weights && Object.keys(weights).length > 0) {
    const isInName = kind === "country" ? index.country : index.sector;
    return { weights, source: "index", index: isInName ? null : (index.key ?? null) };
  }

  if (isBond || (isFund && NOT_EQUITY_NAME.test(input.name) && !EQUITY_NAME.test(input.name))) return { weights: {}, source: "not_equity", index: null };

  const key = isFund ? null : kind === "country" ? countryOfStock(input.isin) : input.sector && isSector(input.sector) ? input.sector : null;
  return key ? { weights: { [key]: 1 }, source: "stock", index: null } : { weights: {}, source: "none", index: null };
}

/** `unknown`: Aktie oder Fonds ohne Angabe. `not_equity`: Anleihen, Gold, Krypto. */
export type ExposureKey = Region | Sector | "unknown" | "not_equity" | (string & {});

export interface ExposureItem {
  key: ExposureKey;
  cents: number;
  /** Woraus sich der Betrag zusammensetzt, größter Anteil zuerst */
  parts: { isin: string; name: string; cents: number }[];
}

const groupKey = (view: ExposureView, key: string) => (view === "region" ? regionOf(key) : key);

/** Verteilt den Wert jeder Position auf ihre Anteile. Größte Gruppe zuerst, Offenes am Ende. */
export function groupExposure(positions: Pick<ReportPosition, "isin" | "name" | "valueCents">[], exposures: Map<string, Record<ExposureKind, Exposure>>, view: ExposureView): ExposureItem[] {
  const groups = new Map<string, Map<string, ExposureItem["parts"][number]>>();
  const add = (key: string, position: (typeof positions)[number], cents: number) => {
    const parts = groups.get(key) ?? new Map<string, ExposureItem["parts"][number]>();
    const part = parts.get(position.isin) ?? { isin: position.isin, name: position.name, cents: 0 };
    part.cents += cents;
    groups.set(key, parts.set(position.isin, part));
  };
  for (const position of positions) {
    const exposure = exposures.get(position.isin)?.[view === "sector" ? "sector" : "country"];
    if (!exposure) continue;
    let rest = position.valueCents;
    const known = Object.entries(exposure.weights).sort(([, a], [, b]) => a - b);
    const isComplete = known.reduce((sum, [, weight]) => sum + weight, 0) > 0.9995;
    known.forEach(([key, weight], i) => {
      // Der größte Anteil bekommt den Rundungsrest, damit die Summe auf den Cent stimmt.
      const cents = isComplete && i === known.length - 1 ? rest : Math.round(position.valueCents * weight);
      rest -= cents;
      add(groupKey(view, key), position, cents);
    });
    if (rest !== 0) add(exposure.source === "not_equity" ? "not_equity" : "unknown", position, rest);
  }
  const isOpen = (key: string) => key === "unknown" || key === "not_equity";
  return [...groups]
    .map(([key, parts]) => {
      const list = [...parts.values()].filter((p) => p.cents > 0).sort((a, b) => b.cents - a.cents);
      return { key, cents: list.reduce((sum, p) => sum + p.cents, 0), parts: list };
    })
    .filter((item) => item.cents > 0)
    .sort((a, b) => Number(isOpen(a.key)) - Number(isOpen(b.key)) || b.cents - a.cents);
}
