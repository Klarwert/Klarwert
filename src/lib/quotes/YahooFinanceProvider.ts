import { toUnitPriceCents } from "@/lib/money";
import { z } from "zod";
import type { AssetClass } from "@/db/types";
import { sectorFrom, type Sector } from "@/lib/portfolio/sectors";
import { httpRequest } from "@/lib/sync/native";
import { isIsin, isWkn } from "./identifiers";
import { euroSymbolsFor } from "./openFigi";
import { yahooQueue, type Priority } from "./queue";
import { QuoteError, type PriceProvider, type QuoteRequest, type QuoteSeries, type SecurityMatch } from "./types";

/**
 * Yahoo Finance über den nativen HTTP-Zugang (Yahoo erlaubt keine Aufrufe aus einer Webseite).
 *
 * Die Suche nach einer ISIN liefert oft nur die Heimatbörse, für den MSCI World ETF z. B. London in
 * Dollar. Gesucht wird deshalb ein Listing in der gewünschten Währung: erst unter den ISIN-Treffern,
 * dann im Verzeichnis OpenFIGI, zuletzt über den offiziellen Namen, wobei Name und Art exakt übereinstimmen müssen. Welche Währung
 * ein Listing wirklich hat, sagt erst der Kursabruf selbst.
 */

const BASE = "https://query2.finance.yahoo.com";

/** Börsen mit Euro-Notierung, in der bevorzugten Reihenfolge. */
const EUR_SUFFIXES = [".DE", ".F", ".SG", ".MU", ".DU", ".HM", ".HA", ".BE", ".AS", ".PA", ".MI", ".MC", ".VI", ".BR", ".LS", ".HE"];

const SearchSchema = z.object({
  quotes: z.array(z.object({ symbol: z.string(), quoteType: z.string().nullish(), longname: z.string().nullish(), shortname: z.string().nullish(), sector: z.string().nullish() })).default([]),
});
type Listing = z.infer<typeof SearchSchema>["quotes"][number];

const ChartSchema = z.object({
  chart: z.object({
    result: z
      .array(
        z.object({
          meta: z.object({
            currency: z.string().nullish(),
            instrumentType: z.string().nullish(),
            longName: z.string().nullish(),
            regularMarketPrice: z.number().nullish(),
            regularMarketTime: z.number().nullish(),
            gmtoffset: z.number().nullish(),
          }),
          timestamp: z.array(z.number()).nullish(),
          events: z
            .object({
              dividends: z.record(z.string(), z.object({ amount: z.number(), date: z.number() })).nullish(),
              splits: z.record(z.string(), z.object({ date: z.number(), numerator: z.number(), denominator: z.number() })).nullish(),
            })
            .nullish(),
          indicators: z.object({ quote: z.array(z.object({ close: z.array(z.number().nullable()).nullish() })) }),
        }),
      )
      .nullish(),
  }),
});

async function get<T extends z.ZodType>(path: string, schema: T, priority: Priority = "price"): Promise<z.infer<T>> {
  const request = () => httpRequest({ method: "GET", url: `${BASE}${path}`, headers: { Accept: "application/json" } });
  const response = await yahooQueue.run(request, priority).catch((e: unknown) => {
    throw e instanceof QuoteError ? e : new QuoteError("unavailable", String(e));
  });
  if (response.status === 404) throw new QuoteError("not_found", "HTTP 404");
  if (response.status !== 200) throw new QuoteError("unavailable", `HTTP ${response.status}`);
  let json: unknown;
  try {
    json = JSON.parse(response.body);
  } catch {
    throw new QuoteError("unavailable", "Antwort ist kein JSON");
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) throw new QuoteError("unavailable", parsed.error.issues[0].message);
  return parsed.data;
}

const search = async (query: string, priority?: Priority) =>
  (await get(`/v1/finance/search?q=${encodeURIComponent(query)}&quotesCount=20&newsCount=0`, SearchSchema, priority)).quotes;

/** Listings, die vermutlich in der gewünschten Währung notieren, beste zuerst. */
export function rankListings(listings: Listing[], currency: string): string[] {
  if (currency !== "EUR") return listings.map((l) => l.symbol);
  const rank = (symbol: string) => EUR_SUFFIXES.findIndex((suffix) => symbol.endsWith(suffix));
  return listings
    .map((l) => l.symbol)
    .filter((symbol) => rank(symbol) !== -1)
    .sort((a, b) => rank(a) - rank(b));
}

const ASSET_CLASSES: Record<string, AssetClass> = {
  ETF: "etf",
  EQUITY: "stock",
  MUTUALFUND: "fund",
  CRYPTOCURRENCY: "crypto",
};

const coinOf = (symbol: string) => symbol.replace(/-[A-Z]{3}$/, "");

/** Dasselbe Wertpapier steht an vielen Börsen. Übrig bleibt je Wertpapier das beste Listing. */
export function groupListings(listings: Listing[], currency: string): SecurityMatch[] {
  const groups = new Map<string, Listing[]>();
  for (const listing of listings) {
    const name = listing.longname ?? listing.shortname;
    if (!name || !listing.quoteType || !(listing.quoteType in ASSET_CLASSES || listing.quoteType === "INDEX")) continue;
    // Kryptowährungen heißen je Währungspaar anders („Bitcoin USD“), gleich bleibt nur das Kürzel.
    const key = `${listing.quoteType}|${listing.quoteType === "CRYPTOCURRENCY" ? coinOf(listing.symbol) : name.toLowerCase()}`;
    groups.set(key, [...(groups.get(key) ?? []), listing]);
  }
  return [...groups.values()].flatMap((group) => {
    const { quoteType, longname, shortname } = group[0];
    const base = { name: longname ?? shortname ?? "", assetClass: ASSET_CLASSES[quoteType ?? ""] ?? ("other" as const) };
    if (quoteType === "CRYPTOCURRENCY") {
      const coin = coinOf(group[0].symbol);
      return [{ ...base, name: base.name.replace(/ [A-Z]{3}$/, ""), symbol: `${coin}-${currency}`, isin: coin }];
    }
    // Indizes stehen ohne Börsenkürzel da. Ihre Währung zeigt sich erst beim Laden.
    const symbol = quoteType === "INDEX" ? group[0].symbol : rankListings(group, currency)[0];
    return symbol ? [{ ...base, symbol, isin: symbol }] : [];
  });
}

/**
 * Kurssymbole zu einer ISIN, die naheliegenden zuerst. Weitergesucht wird nur, wenn die bisherigen
 * nichts taugen: Das Verzeichnis erfährt also nichts von Wertpapieren, die Yahoo selbst kennt.
 * Antwortet das Verzeichnis nicht, sucht Thesarium über den Namen weiter und meldet den Ausfall erst am Ende.
 * Die Branche nennt Yahoo in derselben Antwort, `onSector` hebt sie auf.
 */
async function* findCandidates(request: QuoteRequest, useDirectory: boolean, onSector: (sector: Sector | null) => void): AsyncGenerator<string> {
  const { isin, currency } = request;
  if (!isIsin(isin)) {
    yield* [`${isin}-${currency}`, isin];
    return;
  }
  const direct = await search(isin);
  onSector(sectorFrom(direct[0]?.sector));
  yield* rankListings(direct, currency);
  let outage: QuoteError | null = null;
  if (currency === "EUR" && useDirectory) {
    const symbols = await euroSymbolsFor(isin).catch((e: unknown) => e as QuoteError);
    if (symbols instanceof QuoteError) outage = symbols;
    else yield* symbols;
  }
  if (direct[0]) yield* findByName(direct[0], currency);
  if (outage) throw outage;
}

async function* findByName(home: Listing, currency: string): AsyncGenerator<string> {
  if (!home.longname) {
    yield home.symbol;
    return;
  }
  const sameSecurity = async (query: string) =>
    rankListings((await search(query)).filter((l) => l.longname === home.longname && l.quoteType === home.quoteType), currency);
  yield* await sameSecurity(home.longname);
  // Lange Fondsnamen findet die Suche nur über die ersten Wörter.
  yield* await sameSecurity(home.longname.split(/\s+/).slice(0, 4).join(" "));
  yield home.symbol;
}

const MAX_LISTINGS = 8;

export class YahooFinanceProvider implements PriceProvider {
  readonly id = "yahoo" as const;

  /** `useDirectory`: Findet Yahoo zu einer ISIN keinen Kurs in Euro, hilft das Verzeichnis OpenFIGI. */
  constructor(private readonly useDirectory = false) {}

  async load(request: QuoteRequest, from: string): Promise<QuoteSeries> {
    let sector: Sector | null = null;
    const candidates = request.symbol ? [request.symbol] : findCandidates(request, this.useDirectory, (found) => (sector = found));
    const tried = new Set<string>();
    let other: string | null = null;
    let thin: QuoteSeries | null = null;
    try {
      for await (const symbol of candidates) {
        if (tried.has(symbol)) continue;
        if (tried.size >= MAX_LISTINGS) break;
        tried.add(symbol);
        const series = await this.loadChart(symbol, from).catch((e: unknown) => {
          if (e instanceof QuoteError && e.reason === "not_found") return null;
          throw e;
        });
        if (!series || series.quotes.length === 0) continue;
        if (series.currency !== request.currency) other = series.currency;
        else if (series.quotes.length > 1) return { ...series, sector };
        // Manche Börsen melden nur den letzten Kurs, ohne Verlauf. Das ist besser als nichts, mehr nicht.
        else thin ??= series;
      }
    } catch (e) {
      if (!thin) throw e;
      return { ...thin, sector, isProvisional: true };
    }
    if (thin) return { ...thin, sector };
    if (tried.size === 0) throw new QuoteError("not_found", "Yahoo kennt diese ISIN nicht");
    throw new QuoteError("not_found", other ? `Nur Kurse in ${other} gefunden` : "Kein Kurs gefunden");
  }

  async search(query: string, currency: string): Promise<SecurityMatch[]> {
    const id = query.toUpperCase();
    const listings = await search(isIsin(id) ? id : query, "search");
    const matches = groupListings(listings, currency);
    // Manchmal kennt die Suche nur die Heimatbörse in fremder Währung, WKNs kennt sie gar nicht.
    // Dann hilft das Verzeichnis, zuletzt der offizielle Name.
    const home = listings[0]?.longname;
    if (matches.length === 0 && (isIsin(id) || isWkn(id)) && currency === "EUR" && this.useDirectory) {
      for (const symbol of (await euroSymbolsFor(id, true)).slice(0, 3)) {
        matches.push(...groupListings((await search(symbol, "search")).filter((l) => l.symbol === symbol), currency));
        if (matches.length > 0) break;
      }
    }
    if (matches.length === 0 && home) matches.push(...groupListings(await search(home, "search"), currency));
    return isIsin(id) ? matches.slice(0, 1).map((m) => ({ ...m, isin: id })) : matches;
  }

  async sector(id: string): Promise<Sector | null> {
    const listings = await search(id, "extra");
    return sectorFrom((listings.find((l) => l.symbol === id) ?? listings[0])?.sector);
  }

  private async loadChart(symbol: string, from: string): Promise<QuoteSeries> {
    const start = Math.floor(Date.parse(`${from}T00:00:00Z`) / 1000);
    const end = Math.floor(Date.now() / 1000) + 86_400;
    const { chart } = await get(`/v8/finance/chart/${encodeURIComponent(symbol)}?period1=${start}&period2=${end}&interval=1d&events=div%7Csplit`, ChartSchema);
    const result = chart.result?.[0];
    if (!result) throw new QuoteError("not_found", "Kein Kursverlauf");

    // `close` ist um Aktiensplits bereinigt, aber nicht um Dividenden. Die stehen als eigene
    // Buchungen im Depot, der dividendenbereinigte Kurs würde sie doppelt zählen.
    const offset = result.meta.gmtoffset ?? 0;
    const day = (seconds: number) => new Date((seconds + offset) * 1000).toISOString().slice(0, 10);
    const byDate = new Map<string, number>();
    const closes = result.indicators.quote[0]?.close ?? [];
    (result.timestamp ?? []).forEach((time, i) => {
      const close = closes[i];
      if (close != null && close > 0) byDate.set(day(time), toUnitPriceCents(close));
    });
    const { regularMarketPrice: price, regularMarketTime: time } = result.meta;
    if (price && time) byDate.set(day(time), toUnitPriceCents(price));

    return {
      symbol,
      currency: result.meta.currency ?? "",
      name: result.meta.longName ?? null,
      assetClass: ASSET_CLASSES[result.meta.instrumentType ?? ""] ?? "other",
      quotes: [...byDate].map(([date, priceCents]) => ({ date, priceCents })).sort((a, b) => (a.date < b.date ? -1 : 1)),
      dividends: Object.values(result.events?.dividends ?? {})
        .filter((d) => d.amount > 0)
        .map((d) => ({ date: day(d.date), priceCents: toUnitPriceCents(d.amount) })),
      splits: Object.values(result.events?.splits ?? {})
        .filter((s) => s.numerator > 0 && s.denominator > 0 && s.numerator !== s.denominator)
        .map((s) => ({ date: day(s.date), ratio: s.numerator / s.denominator })),
      sector: null,
      quotedAt: time ? new Date(time * 1000).toISOString() : null,
    };
  }
}
