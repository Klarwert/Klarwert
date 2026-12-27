import type { AssetClass } from "@/db/types";
import type { Sector } from "@/lib/portfolio/sectors";

/**
 * Kursabruf. Ab Werk ausgeschaltet, der Nutzer schaltet ihn bewusst ein.
 *
 * An den Anbieter gehen nur ISIN, Kurssymbol, der offizielle Name eines Wertpapiers und was jemand
 * in die Wertpapiersuche tippt, niemals Stückzahlen, Beträge oder Kontodaten. Das Verzeichnis
 * OpenFIGI bekommt nur ISINs und WKNs, zu denen der Anbieter keinen Kurs in Euro findet.
 */

export type PriceProviderId = "yahoo" | "alpaca" | "manual";

export interface QuoteRequest {
  /** ISIN, bei Kryptowährungen das Kürzel (z. B. BTC) */
  isin: string;
  /** Bereits bekanntes Kurssymbol, erspart die Suche */
  symbol: string | null;
  /** Gewünschte Währung. Thesarium rechnet nicht um, Kurse in anderer Währung werden verworfen. */
  currency: string;
}

export interface Quote {
  /** yyyy-MM-dd */
  date: string;
  priceCents: number;
}

/** Aus einer Aktie werden am Tag `date` `ratio` Aktien. Kleiner als 1 bei einer Zusammenlegung. */
export interface StockSplit {
  date: string;
  ratio: number;
}

export interface QuoteSeries {
  symbol: string;
  currency: string;
  name: string | null;
  assetClass: AssetClass;
  quotes: Quote[];
  /** Ausschüttungen je Stück am Tag des Dividendenabschlags */
  dividends: Quote[];
  /** Aktiensplits im geladenen Zeitraum, die Kurse sind schon darum bereinigt */
  splits: StockSplit[];
  /** Branche einer Aktie, sofern der Anbieter sie nebenbei genannt hat */
  sector: Sector | null;
  /** Börsenzeit des neuesten Kurses als ISO-Zeitstempel */
  quotedAt: string | null;
  /** Notlösung, weil die Suche unterbrochen war. Beim nächsten Abruf sucht Thesarium noch einmal. */
  isProvisional?: boolean;
}

/** Treffer der Wertpapiersuche */
export interface SecurityMatch {
  /** ISIN, wenn danach gesucht wurde, sonst das Kurssymbol */
  isin: string;
  name: string;
  symbol: string;
  assetClass: AssetClass;
}

/** 'not_found': kein passendes Listing. 'unavailable': Dienst antwortet nicht. 'throttled': Er bremst, Thesarium macht später weiter. */
export type QuoteFailure = "not_found" | "unavailable" | "throttled";

export class QuoteError extends Error {
  constructor(readonly reason: QuoteFailure, detail: string) {
    super(detail);
  }
}

export interface PriceProvider {
  readonly id: PriceProviderId;
  /** Tageskurse ab `from` bis heute, einschließlich des aktuellen Kurses. Wirft `QuoteError`. */
  load(request: QuoteRequest, from: string): Promise<QuoteSeries>;
  /** Sucht nach Name, ISIN oder Kürzel. Fehlt, wenn der Anbieter keine Suche hat. */
  search?(query: string, currency: string): Promise<SecurityMatch[]>;
  /** Branche einer Aktie. null, wenn der Anbieter keine nennt. */
  sector?(id: string): Promise<Sector | null>;
}
