import { getDb } from "@/db/client";
import { saveAutoPrices } from "@/db/repositories/depot";
import { clearNotFound, listNotFound, listSecurities, listStocksWithoutSector, listStockSplits, markNotFound, saveDetectedSecurity, saveSector, saveSecurityDividends, saveStockSplits } from "@/db/repositories/securities";
import { getAllSettings, getSetting, setSetting } from "@/db/repositories/settings";
import { todayIso } from "@/lib/dates";
import { addDays } from "@/lib/portfolio/performance";
import { getVaultOverview, saveAlpaca } from "@/lib/sync/vault";
import { AlpacaProvider } from "./AlpacaProvider";
import { isIsin } from "./identifiers";
import { getQuoteProgress, setQuoteProgress } from "./progress";
import { alpacaQueue, openFigiQueue, yahooQueue } from "./queue";
import { QuoteError, type PriceProvider, type PriceProviderId, type QuoteFailure, type QuoteRequest, type QuoteSeries, type SecurityMatch } from "./types";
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
  /** Der Abruf darf fehlende Kürzel bei OpenFIGI nachschlagen. Ältere Zustimmungen kannten nur Yahoo. */
  directoryAccepted: boolean;
}

export async function getQuoteSettings(): Promise<QuoteSettings> {
  const all = await getAllSettings();
  return {
    enabled: all.quotes_enabled === "1",
    providerId: (all.quotes_provider as PriceProviderId | undefined) ?? "yahoo",
    privacyAccepted: all.quotes_privacy_accepted !== "0",
    directoryAccepted: all.quotes_privacy_accepted === "2",
  };
}

export async function saveQuoteSettings(settings: QuoteSettings): Promise<void> {
  const before = await getQuoteSettings();
  if (before.providerId !== settings.providerId || before.directoryAccepted !== settings.directoryAccepted) await clearNotFound();
  if (before.providerId !== settings.providerId) {
    // Die Pause galt dem bisherigen Anbieter.
    await setSetting("quotes_paused_until", "0");
    setQuoteProgress({ resumeAt: 0 });
  }
  await setSetting("quotes_enabled", settings.enabled ? "1" : "0");
  await setSetting("quotes_provider", settings.providerId);
  await setSetting("quotes_privacy_accepted", settings.directoryAccepted ? "2" : settings.privacyAccepted ? "1" : "0");
}

/** Ist ein Zugang zu Alpaca hinterlegt? Auslesen lässt er sich nicht mehr. */
export async function hasAlpacaAccess(): Promise<boolean> {
  // Ganz alte Versionen hatten die Zugangsdaten in der Datenbank.
  const db = await getDb();
  const old = await db.select<{ key: string; value: string }[]>(
    "select key, value from settings where key in ('quotes_alpaca_key', 'quotes_alpaca_secret')",
  );
  if (old.length > 0) {
    const value = (name: string) => old.find((o) => o.key === name)?.value ?? "";
    const [key, secret] = [value("quotes_alpaca_key"), value("quotes_alpaca_secret")];
    if (key && secret && !(await getVaultOverview()).alpaca) await saveAlpaca(key, secret);
    await db.execute("delete from settings where key in ('quotes_alpaca_key', 'quotes_alpaca_secret')");
  }
  return (await getVaultOverview()).alpaca;
}

// --- Abruf --------------------------------------------------------------------

const REFRESH_INTERVAL_MS = 4 * 3_600_000;
/** Vor der ersten Buchung etwas Vorlauf, damit der Startkurs kein Feiertag ist. */
const LEAD_DAYS = 7;
const DEFAULT_HISTORY_DAYS = 365;
/** So lange fragt Thesarium nicht noch einmal nach einem verkauften Wertpapier, das der Anbieter nicht kennt. */
const NOT_FOUND_DAYS = 30;
/** Erfundene Wertpapiere aus den Beispieldaten, siehe demoDepot.ts */
const EXAMPLE_PREFIX = "XX";

export interface PriceRefreshResult {
  status: "done" | "disabled" | "recent";
  updated: number;
  failed: { isin: string; name: string; reason: QuoteFailure; detail: string }[];
  /** Der Anbieter bremst. Den Rest holt Thesarium ab diesem Zeitpunkt von selbst. */
  resumeAt: number | null;
}

const NOTHING = { updated: 0, failed: [], resumeAt: null };

interface Target {
  isin: string;
  name: string;
  from: string;
  /** Beginn des ganzen Verlaufs, falls er nach einem Aktiensplit neu geladen werden muss */
  fullFrom: string;
  /** Im Depot, auf der Merkliste, im Sparplan oder im Vergleich. Sonst ist es längst verkauft. */
  held: boolean;
}

interface StoredRange {
  isin: string;
  first_date: string;
  last_date: string;
  /** Weiter zurück wurde schon gefragt, ältere Kurse gibt es also nicht */
  history_from: string | null;
  /** Ab hier sind Aktiensplits bekannt */
  splits_from: string | null;
}

async function loadStoredRanges(): Promise<Map<string, StoredRange>> {
  const db = await getDb();
  const rows = await db.select<StoredRange[]>(
    `select p.isin, min(p.date_str) as first_date, max(p.date_str) as last_date, max(s.history_from) as history_from, max(s.splits_from) as splits_from
     from depot_prices p left join securities s on s.isin = p.isin where p.source = 'auto' group by p.isin`,
  );
  return new Map(rows.map((r) => [r.isin, r]));
}

const historyStart = (have: StoredRange) => (have.history_from && have.history_from < have.first_date ? have.history_from : have.first_date);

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

  const notFound = await listNotFound(addDays(today, -NOT_FOUND_DAYS));
  const targets: Target[] = [];
  for (const w of wanted) {
    if (w.isin.startsWith(EXAMPLE_PREFIX) || (!w.held && notFound.has(w.isin))) continue;
    const start = addDays(w.start < fallback ? w.start : fallback, -LEAD_DAYS);
    const have = known.get(w.isin);
    const complete = have && (have.first_date <= addDays(start, LEAD_DAYS + 7) || (have.history_from ?? today) <= start) && (have.splits_from ?? "9999") <= start;
    // Früher verkaufte Wertpapiere brauchen nach dem ersten Abruf keine neuen Kurse mehr.
    if (complete && !w.held) continue;
    targets.push({ isin: w.isin, name: w.name, from: complete ? have.last_date : start, fullFrom: complete ? historyStart(have) : start, held: w.held });
  }
  // Was im Depot liegt, kommt zuerst dran. Verkauftes braucht nur noch der Verlauf.
  return targets.sort((a, b) => Number(b.held) - Number(a.held));
}

async function createAlpaca(): Promise<AlpacaProvider> {
  if (!(await hasAlpacaAccess())) throw new QuoteError("unavailable", "Kein Zugang zu Alpaca hinterlegt");
  return new AlpacaProvider();
}

let running: Promise<PriceRefreshResult> | null = null;

/** Lädt fehlende Kurse. Ohne `force` höchstens alle vier Stunden. */
export function refreshPrices(force = false): Promise<PriceRefreshResult> {
  running ??= loadPrices(force).finally(() => {
    running = null;
  });
  return running;
}

/** Was nach einer Bremse des Anbieters noch offen ist */
let unfinished = new Set<string>();

/** Macht nach einer Pause mit den Wertpapieren weiter, die noch fehlen. Sonst tut es nichts. */
export async function resumePrices(): Promise<PriceRefreshResult> {
  if (unfinished.size === 0 || Date.now() < getQuoteProgress().resumeAt) return { status: "recent", ...NOTHING };
  running ??= loadPrices(true, unfinished).finally(() => {
    running = null;
  });
  return running;
}

async function loadPrices(force: boolean, only?: Set<string>): Promise<PriceRefreshResult> {
  const settings = await getQuoteSettings();
  if (!settings.enabled || settings.providerId === "manual") {
    unfinished = new Set();
    setQuoteProgress({ open: 0, resumeAt: 0 });
    return { status: "disabled", ...NOTHING };
  }
  const last = Date.parse(await getSetting("quotes_last_refresh")) || 0;
  if (!force && Date.now() - last < REFRESH_INTERVAL_MS) return { status: "recent", ...NOTHING };

  const provider = await createProvider(settings);
  const targets = (await findTargets(await getSetting("portfolio_benchmark"))).filter((t) => !only || only.has(t.isin));
  const result = await loadTargets(provider, targets);
  unfinished = new Set(result.failed.filter((f) => f.reason === "throttled").map((f) => f.isin));
  setQuoteProgress({ open: unfinished.size, resumeAt: result.resumeAt ?? 0 });
  if (unfinished.size === 0 && (result.updated > 0 || result.failed.every((f) => f.reason === "not_found"))) {
    await setSetting("quotes_last_refresh", new Date().toISOString());
  }
  if (unfinished.size === 0) await loadSectors(provider);
  return result;
}

const SECTOR_DAYS = 180;
/** In so vielen Tagen hat jede Börse mehr als einen Kurs. */
const THIN_DAYS = 14;

/** Schlägt die Branche der Aktien im Depot nach. Fehlt sie, ist das kein Fehler des Kursabrufs: Der nächste holt sie nach. */
async function loadSectors(provider: PriceProvider): Promise<void> {
  if (!provider.sector) return;
  const stocks = await listStocksWithoutSector(addDays(todayIso(), -SECTOR_DAYS));
  await Promise.all(
    stocks.map(async ({ isin, symbol }) => {
      try {
        // Zu manchen ISINs findet die Suche nichts, zum Kurssymbol daraus schon.
        await saveSector(isin, await provider.sector!(symbol ?? isin));
      } catch (e) {
        if (!(e instanceof QuoteError)) throw e;
      }
    }),
  );
}

const queueOf = (providerId: PriceProviderId) => (providerId === "alpaca" ? alpacaQueue : yahooQueue);

async function createProvider(settings: QuoteSettings): Promise<PriceProvider> {
  const isAlpaca = settings.providerId === "alpaca";
  // Eine Pause gilt auch nach einem Neustart weiter, sonst liefe Thesarium sofort in die nächste.
  queueOf(settings.providerId).restUntil(Number(await getSetting("quotes_paused_until")));
  return isAlpaca ? createAlpaca() : new YahooFinanceProvider(settings.directoryAccepted);
}

/** Lädt den Verlauf und sucht noch einmal, wenn das gemerkte Kurssymbol über Wochen nur einen einzigen Kurs kennt. */
async function loadSeries(provider: PriceProvider, request: QuoteRequest, from: string): Promise<QuoteSeries> {
  const series = await provider.load(request, from);
  if (!request.symbol || series.quotes.length > 1 || from > addDays(todayIso(), -THIN_DAYS)) return series;
  try {
    return await provider.load({ ...request, symbol: null }, from);
  } catch (e) {
    if (!(e instanceof QuoteError)) throw e;
    return { ...series, isProvisional: e.reason !== "not_found" };
  }
}

async function loadTargets(provider: PriceProvider, targets: Target[]): Promise<PriceRefreshResult> {
  const currency = await getSetting("currency");
  const securities = await listSecurities();
  const knownSplits = new Set((await listStockSplits()).map((s) => `${s.isin} ${s.date}`));
  const result: PriceRefreshResult = { status: "done", updated: 0, failed: [], resumeAt: null };
  // Vergleich und Kursabruf können zugleich laufen, deshalb zählt jeder seinen Teil dazu und wieder weg.
  const count = (total: number, done: number) => setQuoteProgress({ total: getQuoteProgress().total + total, done: getQuoteProgress().done + done });
  count(targets.length, 0);
  let finished = 0;

  const loadTarget = async ({ isin, name, from, fullFrom, held }: Target) => {
    const security = securities.get(isin);
    try {
      const symbol = security?.symbol && (security.symbol_currency ?? currency) === currency ? security.symbol : null;
      let series = await loadSeries(provider, { isin, currency, symbol }, from);
      // Nach einem Aktiensplit passen die gespeicherten Kurse davor nicht mehr. Dann lädt Thesarium den Verlauf neu.
      if (fullFrom < from && series.splits.some((s) => !knownSplits.has(`${isin} ${s.date}`))) series = await provider.load({ isin, currency, symbol: series.symbol }, fullFrom);
      await saveAutoPrices(isin, series.quotes, series.currency);
      await saveSecurityDividends(isin, series.dividends, series.currency);
      await saveStockSplits(isin, series.splits);
      await saveDetectedSecurity({
        isin,
        name: series.name,
        assetClass: series.assetClass,
        symbol: series.isProvisional ? null : series.symbol,
        symbolCurrency: series.isProvisional ? null : series.currency,
        quotedAt: series.quotedAt,
        historyFrom: series.isProvisional ? null : from,
        sector: series.sector,
      });
      result.updated += 1;
    } catch (e) {
      const error = e instanceof QuoteError ? e : new QuoteError("unavailable", String(e));
      // Verkaufte und abgelaufene Wertpapiere rechnet Thesarium mit den Preisen aus den Buchungen, da fehlt nichts.
      if (held || error.reason !== "not_found") result.failed.push({ isin, name, reason: error.reason, detail: error.message });
      else await markNotFound(isin);
    }
  };
  // Alle zugleich: Wann welche Anfrage wirklich rausgeht, regelt queue.ts. So kommen genug Kennungen für
  // eine gemeinsame Anfrage beim Verzeichnis zusammen.
  try {
    await Promise.all(
      targets.map(async (target) => {
        await loadTarget(target);
        finished += 1;
        count(0, 1);
      }),
    );
  } finally {
    count(-targets.length, -finished);
  }
  if (result.failed.some((f) => f.reason === "throttled")) {
    const quotesPaused = queueOf(provider.id).pausedUntil;
    result.resumeAt = Math.max(quotesPaused, openFigiQueue.pausedUntil, Date.now());
    await setSetting("quotes_paused_until", String(quotesPaused));
  }
  return result;
}

// --- Einzelne Wertpapiere, auch ohne sie zu besitzen ---------------------------------------

const fetchedAt = new Map<string, number>();

/** Lädt Kurse ab `from` für einen Vergleich. Was schon da und frisch ist, wird nicht noch einmal geholt. */
export async function ensurePrices(securities: { isin: string; name: string }[], from: string): Promise<PriceRefreshResult> {
  const settings = await getQuoteSettings();
  if (!settings.enabled || settings.providerId === "manual") return { status: "disabled", ...NOTHING };
  const stored = await loadStoredRanges();
  const queue: Target[] = [];
  for (const { isin, name } of securities) {
    if (isin.startsWith(EXAMPLE_PREFIX)) continue;
    const have = stored.get(isin);
    const complete = have && (have.first_date <= addDays(from, LEAD_DAYS) || (have.history_from ?? "9999") <= from);
    const fresh = Date.now() - (fetchedAt.get(isin) ?? 0) < REFRESH_INTERVAL_MS;
    if (complete && fresh) continue;
    queue.push({ isin, name, from: complete ? have.last_date : from, fullFrom: complete ? historyStart(have) : from, held: true });
  }
  if (queue.length === 0) return { status: "recent", ...NOTHING };
  const wanted = queue.map((t) => t.isin);
  const result = await loadTargets(await createProvider(settings), queue);
  for (const isin of wanted) if (!result.failed.some((f) => f.isin === isin)) fetchedAt.set(isin, Date.now());
  return result;
}

/** Sucht Wertpapiere beim Kursanbieter. Leer, wenn Kurse ausgeschaltet sind. */
export async function searchSecurities(query: string): Promise<SecurityMatch[]> {
  const settings = await getQuoteSettings();
  if (!settings.enabled || settings.providerId !== "yahoo") return [];
  const matches = (await (await createProvider(settings)).search?.(query.trim(), await getSetting("currency"))) ?? [];
  // Ein Treffer ohne ISIN kann ein Wertpapier sein, das Thesarium schon kennt. Es soll nicht doppelt dastehen.
  const known = new Map([...(await listSecurities()).values()].filter((s) => s.symbol && isIsin(s.isin)).map((s) => [s.symbol, s.isin]));
  return matches.map((m) => (isIsin(m.isin) ? m : { ...m, isin: known.get(m.symbol) ?? m.isin }));
}
