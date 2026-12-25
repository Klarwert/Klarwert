import { invoke } from "@tauri-apps/api/core";
import { getDb } from "@/db/client";
import { saveAutoPrices } from "@/db/repositories/depot";
import { listSecurities, saveDetectedSecurity, saveSecurityDividends } from "@/db/repositories/securities";
import { getAllSettings, getSetting, setSetting } from "@/db/repositories/settings";
import { todayIso } from "@/lib/dates";
import { addDays } from "@/lib/portfolio/performance";
import { AlpacaProvider } from "./AlpacaProvider";
import { QuoteError, type PriceProvider, type PriceProviderId, type QuoteFailure, type SecurityMatch } from "./types";
import { YahooFinanceProvider } from "./YahooFinanceProvider";

export type { PriceProviderId, SecurityMatch };

/**
 * Kursabruf: lädt fehlende Tageskurse für alle Wertpapiere und den Vergleichsindex und speichert sie
 * in depot_prices. Alle Auswertungen lesen nur aus der Datenbank, nie direkt aus dem Netz.
 */

// --- Einstellungen ------------------------------------------------------------

export interface QuoteSettings {
  enabled: boolean;
  providerId: PriceProviderId;
  privacyAccepted: boolean;
}

export interface AlpacaCredentials {
  key: string;
  secret: string;
}

export async function getQuoteSettings(): Promise<QuoteSettings> {
  const all = await getAllSettings();
  return {
    enabled: all.quotes_enabled === "1",
    providerId: (all.quotes_provider as PriceProviderId | undefined) ?? "yahoo",
    privacyAccepted: all.quotes_privacy_accepted === "1",
  };
}

export async function saveQuoteSettings(settings: QuoteSettings): Promise<void> {
  await setSetting("quotes_enabled", settings.enabled ? "1" : "0");
  await setSetting("quotes_provider", settings.providerId);
  await setSetting("quotes_privacy_accepted", settings.privacyAccepted ? "1" : "0");
}

/** Liegt verschlüsselt beim nativen Teil und wird nur gelesen, wenn Alpaca auch gewählt ist. */
export async function getAlpacaCredentials(): Promise<AlpacaCredentials> {
  const [key, secret] = await invoke<[string, string]>("get_api_credential");
  if (key && secret) return { key, secret };

  // Ganz alte Versionen hatten die Zugangsdaten in der Datenbank.
  const db = await getDb();
  const old = await db.select<{ key: string; value: string }[]>(
    "select key, value from settings where key in ('quotes_alpaca_key', 'quotes_alpaca_secret')",
  );
  const value = (name: string) => old.find((o) => o.key === name)?.value ?? "";
  const moved = { key: value("quotes_alpaca_key"), secret: value("quotes_alpaca_secret") };
  if (moved.key && moved.secret) await saveAlpacaCredentials(moved);
  if (old.length > 0) await db.execute("delete from settings where key in ('quotes_alpaca_key', 'quotes_alpaca_secret')");
  return moved;
}

export async function saveAlpacaCredentials(credentials: AlpacaCredentials): Promise<void> {
  await invoke("set_api_credential", { key: credentials.key, secret: credentials.secret });
}

// --- Abruf --------------------------------------------------------------------

const REFRESH_INTERVAL_MS = 4 * 3_600_000;
const PARALLEL_REQUESTS = 4;
/** Vor der ersten Buchung etwas Vorlauf, damit der Startkurs kein Feiertag ist. */
const LEAD_DAYS = 7;
const DEFAULT_HISTORY_DAYS = 365;
/** Erfundene Wertpapiere aus den Beispieldaten, siehe demoDepot.ts */
const EXAMPLE_PREFIX = "XX";

export interface PriceRefreshResult {
  status: "done" | "disabled" | "recent";
  updated: number;
  failed: { isin: string; name: string; reason: QuoteFailure; detail: string }[];
}

interface Target {
  isin: string;
  name: string;
  from: string;
}

interface StoredRange {
  isin: string;
  first_date: string;
  last_date: string;
  /** Weiter zurück wurde schon gefragt, ältere Kurse gibt es also nicht */
  history_from: string | null;
}

async function loadStoredRanges(): Promise<Map<string, StoredRange>> {
  const db = await getDb();
  const rows = await db.select<StoredRange[]>(
    `select p.isin, min(p.date_str) as first_date, max(p.date_str) as last_date, max(s.history_from) as history_from
     from depot_prices p left join securities s on s.isin = p.isin where p.source = 'auto' group by p.isin`,
  );
  return new Map(rows.map((r) => [r.isin, r]));
}

/** Welche Kurse fehlen? Je Wertpapier ab der ersten Buchung oder ab dem letzten gespeicherten Kurs. */
async function findTargets(benchmark: string): Promise<Target[]> {
  const db = await getDb();
  const rows = await db.select<{ isin: string; name: string; first_trade: string | null; shares: number }[]>(
    `select isin, max(name) as name, min(trade_date) as first_trade, sum(held) as shares from (
         select isin, name, null as trade_date, 1 as held from depot_positions
         union all
         select isin, name, trade_date, 0 as held from depot_transactions where isin is not null and type <> 'dividend'
         union all
         select isin, name, null as trade_date, 1 as held from watchlist
         union all
         select isin, name, start_date as trade_date, 1 as held from savings_plans
     ) group by isin`,
  );
  const known = await loadStoredRanges();
  const today = todayIso();
  const fallback = addDays(today, -DEFAULT_HISTORY_DAYS);
  const firstTrades = rows.map((r) => r.first_trade).filter((d): d is string => d !== null).sort();

  const wanted = rows.map((r) => ({ isin: r.isin, name: r.name, start: r.first_trade ?? fallback, held: r.shares > 0 }));
  if (benchmark && rows.length > 0 && !wanted.some((w) => w.isin === benchmark && w.start <= (firstTrades[0] ?? fallback))) {
    wanted.push({ isin: benchmark, name: benchmark, start: firstTrades[0] ?? fallback, held: true });
  }

  const targets: Target[] = [];
  for (const w of wanted) {
    if (w.isin.startsWith(EXAMPLE_PREFIX)) continue;
    const start = addDays(w.start < fallback ? w.start : fallback, -LEAD_DAYS);
    const have = known.get(w.isin);
    const complete = have && (have.first_date <= addDays(start, LEAD_DAYS + 7) || (have.history_from ?? today) <= start);
    // Früher verkaufte Wertpapiere brauchen nach dem ersten Abruf keine neuen Kurse mehr.
    if (complete && !w.held) continue;
    targets.push({ isin: w.isin, name: w.name, from: complete ? have.last_date : start });
  }
  return targets;
}

async function createAlpaca(): Promise<AlpacaProvider> {
  const { key, secret } = await getAlpacaCredentials();
  return new AlpacaProvider(key, secret);
}

let running: Promise<PriceRefreshResult> | null = null;

/** Lädt fehlende Kurse. Ohne `force` höchstens alle vier Stunden. */
export function refreshPrices(force = false): Promise<PriceRefreshResult> {
  running ??= loadPrices(force).finally(() => {
    running = null;
  });
  return running;
}

async function loadPrices(force: boolean): Promise<PriceRefreshResult> {
  const settings = await getQuoteSettings();
  if (!settings.enabled || settings.providerId === "manual") return { status: "disabled", updated: 0, failed: [] };
  const last = Date.parse(await getSetting("quotes_last_refresh")) || 0;
  if (!force && Date.now() - last < REFRESH_INTERVAL_MS) return { status: "recent", updated: 0, failed: [] };

  const result = await loadTargets(await createProvider(settings.providerId), await findTargets(await getSetting("portfolio_benchmark")));
  if (result.updated > 0 || result.failed.every((f) => f.reason === "not_found")) {
    await setSetting("quotes_last_refresh", new Date().toISOString());
  }
  return result;
}

const createProvider = async (id: PriceProviderId): Promise<PriceProvider> => (id === "alpaca" ? createAlpaca() : new YahooFinanceProvider());

async function loadTargets(provider: PriceProvider, queue: Target[]): Promise<PriceRefreshResult> {
  const currency = await getSetting("currency");
  const securities = await listSecurities();
  const result: PriceRefreshResult = { status: "done", updated: 0, failed: [] };

  const worker = async () => {
    for (let target = queue.shift(); target; target = queue.shift()) {
      const { isin, name, from } = target;
      const security = securities.get(isin);
      try {
        const symbol = security?.symbol && (security.symbol_currency ?? currency) === currency ? security.symbol : null;
        const series = await provider.load({ isin, currency, symbol }, from);
        await saveAutoPrices(isin, series.quotes, series.currency);
        await saveSecurityDividends(isin, series.dividends, series.currency);
        await saveDetectedSecurity({
          isin,
          name: series.name,
          assetClass: series.assetClass,
          symbol: series.symbol,
          symbolCurrency: series.currency,
          quotedAt: series.quotedAt,
          historyFrom: from,
        });
        result.updated += 1;
      } catch (e) {
        const error = e instanceof QuoteError ? e : new QuoteError("unavailable", String(e));
        result.failed.push({ isin, name, reason: error.reason, detail: error.message });
      }
    }
  };
  await Promise.all(Array.from({ length: PARALLEL_REQUESTS }, worker));
  return result;
}

// --- Einzelne Wertpapiere, auch ohne sie zu besitzen ---------------------------------------

const fetchedAt = new Map<string, number>();

/** Lädt Kurse ab `from` für einen Vergleich. Was schon da und frisch ist, wird nicht noch einmal geholt. */
export async function ensurePrices(securities: { isin: string; name: string }[], from: string): Promise<PriceRefreshResult> {
  const settings = await getQuoteSettings();
  if (!settings.enabled || settings.providerId === "manual") return { status: "disabled", updated: 0, failed: [] };
  const stored = await loadStoredRanges();
  const queue: Target[] = [];
  for (const { isin, name } of securities) {
    if (isin.startsWith(EXAMPLE_PREFIX)) continue;
    const have = stored.get(isin);
    const complete = have && (have.first_date <= addDays(from, LEAD_DAYS) || (have.history_from ?? "9999") <= from);
    const fresh = Date.now() - (fetchedAt.get(isin) ?? 0) < REFRESH_INTERVAL_MS;
    if (complete && fresh) continue;
    queue.push({ isin, name, from: complete ? have.last_date : from });
  }
  if (queue.length === 0) return { status: "recent", updated: 0, failed: [] };
  const wanted = queue.map((t) => t.isin);
  const result = await loadTargets(await createProvider(settings.providerId), queue);
  for (const isin of wanted) if (!result.failed.some((f) => f.isin === isin)) fetchedAt.set(isin, Date.now());
  return result;
}

/** Sucht Wertpapiere beim Kursanbieter. Leer, wenn Kurse ausgeschaltet sind. */
export async function searchSecurities(query: string): Promise<SecurityMatch[]> {
  const settings = await getQuoteSettings();
  if (!settings.enabled || settings.providerId !== "yahoo") return [];
  return new YahooFinanceProvider().search(query.trim(), await getSetting("currency"));
}
