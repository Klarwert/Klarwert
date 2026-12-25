import { toUnitPriceCents } from "@/lib/money";
import { QuoteError, type PriceProvider, type Quote, type QuoteRequest, type QuoteSeries } from "./types";

/**
 * Alpaca Markets: US-Kurse in Dollar mit eigenem Zugang. Die Schlüssel verwahrt der native Teil (vault.rs).
 * Alpaca kennt keine ISIN, als Kennung der Position muss das Kurssymbol eingetragen sein.
 */

const BASE = "https://data.alpaca.markets/v2";

interface BarsResponse {
  bars?: { t: string; c: number }[] | null;
  next_page_token?: string | null;
}

export class AlpacaProvider implements PriceProvider {
  readonly id = "alpaca" as const;

  constructor(
    private readonly apiKey: string,
    private readonly apiSecret: string,
  ) {}

  async load(request: QuoteRequest, from: string): Promise<QuoteSeries> {
    if (request.currency !== "USD") throw new QuoteError("not_found", "Alpaca liefert nur Kurse in USD");
    const symbol = request.symbol ?? request.isin;
    const quotes: Quote[] = [];
    let pageToken: string | null = null;
    do {
      const params = new URLSearchParams({ start: `${from}T00:00:00Z`, timeframe: "1Day", feed: "iex", adjustment: "split", limit: "1000" });
      if (pageToken) params.set("page_token", pageToken);
      const response = await fetch(`${BASE}/stocks/${encodeURIComponent(symbol)}/bars?${params.toString()}`, {
        headers: { Accept: "application/json", "APCA-API-KEY-ID": this.apiKey, "APCA-API-SECRET-KEY": this.apiSecret },
      }).catch((e: unknown) => {
        throw new QuoteError("unavailable", String(e));
      });
      if (!response.ok) throw new QuoteError(response.status === 404 || response.status === 422 ? "not_found" : "unavailable", `HTTP ${response.status}`);
      const data = (await response.json()) as BarsResponse;
      for (const bar of data.bars ?? []) quotes.push({ date: bar.t.slice(0, 10), priceCents: toUnitPriceCents(bar.c) });
      pageToken = data.next_page_token ?? null;
    } while (pageToken);
    if (quotes.length === 0) throw new QuoteError("not_found", "Kein Kurs gefunden");
    return { symbol, currency: "USD", name: null, assetClass: "stock", quotes, dividends: [], quotedAt: null };
  }
}
