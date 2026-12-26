import type { AssetClass } from "@/db/types";

/**
 * Kursabruf. Ab Werk ausgeschaltet, der Nutzer schaltet ihn bewusst ein.
 *
 * An den Anbieter gehen nur ISIN, Kurssymbol, der offizielle Name eines Wertpapiers und was jemand
 * in die Wertpapiersuche tippt, niemals Stückzahlen, Beträge oder Kontodaten. Das Verzeichnis
 * OpenFIGI bekommt nur einzelne ISINs, zu denen der Anbieter keinen Kurs in Euro findet.
 */

export type PriceProviderId = "yahoo" | "alpaca" | "manual";

export interface QuoteRequest {
  /** ISIN, bei Kryptowährungen das Kürzel (z. B. BTC) */
  isin: string;
  /** Bereits bekanntes Kurssymbol, erspart die Suche */
  symbol: string | null;
  /** Gewünschte Währung. Klarwert rechnet nicht um, Kurse in anderer Währung werden verworfen. */
  currency: string;
}

export interface Quote {
  /** yyyy-MM-dd */
  date: string;
  priceCents: number;
}

export interface QuoteSeries {
  symbol: string;
  currency: string;
  name: string | null;
  assetClass: AssetClass;
  quotes: Quote[];
  /** Ausschüttungen je Stück am Tag des Dividendenabschlags */
  dividends: Quote[];
  /** Börsenzeit des neuesten Kurses als ISO-Zeitstempel */
  quotedAt: string | null;
}

/** Treffer der Wertpapiersuche */
export interface SecurityMatch {
  /** ISIN, wenn danach gesucht wurde, sonst das Kurssymbol */
  isin: string;
  name: string;
  symbol: string;
  assetClass: AssetClass;
}

/** 'not_found': kein passendes Listing. 'unavailable': Dienst antwortet nicht oder drosselt. */
export type QuoteFailure = "not_found" | "unavailable";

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
}
