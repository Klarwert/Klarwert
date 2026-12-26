import { getDb } from "@/db/client";
import { todayIso } from "@/lib/dates";
import type { AssetWithOwners } from "@/db/repositories/assets";
import { netWorthDates, type NetWorthPeriod } from "@/lib/netWorthDates";
import { listDepotTransactions } from "@/db/repositories/depotTransactions";
import { fetchPriceSeries } from "@/db/repositories/depot";
import type { AssetClass } from "@/db/types";
import { groupOf, isDebt, type WealthGroup } from "@/lib/portfolio/allocation";
import { bridgeTransfers, parseShares, toLedger, type LedgerTx } from "@/lib/portfolio/ledger";
import type { PositionNow, PricePoint } from "@/lib/portfolio/performance";
import { depotValuesAt } from "@/lib/portfolio/valuation";

interface AnchorInfo {
  id: number;
  value: number;
  date: string;
}

interface TxLite {
  asset_id: number;
  booking_date: string;
  amount_cents: number;
}

interface ValueHistoryLite {
  asset_id: number;
  valued_at: string;
  value_cents: number;
}

/**
 * Ein Konto kann mehrere 'anchor'-Einträge haben: den Erstimport-Anker plus spätere
 * Saldo-Korrekturen (siehe UpdateValueModal) – jede Korrektur setzt einen neuen Anker,
 * der ab ihrem Datum den vorherigen ablöst. Darum je Asset eine (nach Datum/Id) sortierte
 * Liste statt eines einzelnen Werts.
 */
async function fetchAnchors(): Promise<Map<number, AnchorInfo[]>> {
  const db = await getDb();
  const rows = await db.select<{ id: number; asset_id: number; valued_at: string; value_cents: number }[]>(
    "select id, asset_id, valued_at, value_cents from value_history where source = 'anchor' order by valued_at asc, id asc",
  );
  const map = new Map<number, AnchorInfo[]>();
  for (const r of rows) {
    const list = map.get(r.asset_id) ?? [];
    list.push({ id: r.id, value: r.value_cents, date: r.valued_at });
    map.set(r.asset_id, list);
  }
  return map;
}

/** Der zum Stichtag gültige Anker: der letzte Anker mit Datum <= cutoff. */
function anchorAt(anchorList: AnchorInfo[], cutoff: string): AnchorInfo | undefined {
  let result: AnchorInfo | undefined;
  for (const a of anchorList) {
    if (a.date > cutoff) break;
    result = a;
  }
  return result;
}

async function fetchTransactionsLite(): Promise<TxLite[]> {
  const db = await getDb();
  return db.select<TxLite[]>(
    "select asset_id, booking_date, amount_cents from transactions where is_deleted = 0",
  );
}

async function fetchValuableHistory(): Promise<Map<number, ValueHistoryLite[]>> {
  const db = await getDb();
  const rows = await db.select<ValueHistoryLite[]>(
    "select asset_id, valued_at, value_cents from value_history order by valued_at asc, id asc",
  );
  const map = new Map<number, ValueHistoryLite[]>();
  for (const r of rows) {
    const list = map.get(r.asset_id) ?? [];
    list.push(r);
    map.set(r.asset_id, list);
  }
  return map;
}

function accountBalanceAt(
  assetId: number,
  cutoff: string,
  anchors: Map<number, AnchorInfo[]>,
  txByAsset: Map<number, TxLite[]>,
): number {
  const anchor = anchorAt(anchors.get(assetId) ?? [], cutoff);
  const anchorValue = anchor?.value ?? 0;
  const anchorDate = anchor?.date ?? "0000-01-01";
  const txs = txByAsset.get(assetId) ?? [];
  let sum = 0;
  for (const tx of txs) {
    if (tx.booking_date > anchorDate && tx.booking_date <= cutoff) {
      sum += tx.amount_cents;
    }
  }
  return anchorValue + sum;
}

function valuableValueAt(
  assetId: number,
  cutoff: string,
  historyByAsset: Map<number, ValueHistoryLite[]>,
): number {
  const history = historyByAsset.get(assetId) ?? [];
  let value = 0;
  for (const entry of history) {
    if (entry.valued_at <= cutoff) value = entry.value_cents;
    else break;
  }
  return value;
}

function groupByAsset(txs: TxLite[]): Map<number, TxLite[]> {
  const map = new Map<number, TxLite[]>();
  for (const tx of txs) {
    const list = map.get(tx.asset_id) ?? [];
    list.push(tx);
    map.set(tx.asset_id, list);
  }
  return map;
}

interface DepotData {
  positions: PositionNow[];
  ledger: LedgerTx[];
  prices: Map<string, PricePoint[]>;
}

/**
 * Ein Wertpapierdepot ist kein Kassenkonto: sein Wert ist Stückzahl mal Kurs, nicht Anker plus
 * Buchungen. Das ist die bewusste Ausnahme von der sonst geltenden Kontostandsregel.
 */
async function fetchDepotData(): Promise<DepotData> {
  const db = await getDb();
  const [positions, transactions, prices] = await Promise.all([
    db.select<{ asset_id: number; isin: string; shares_amount: string; purchase_price_cents: number }[]>(
      "select asset_id, isin, shares_amount, purchase_price_cents from depot_positions",
    ),
    listDepotTransactions(),
    fetchPriceSeries(),
  ]);
  return {
    positions: positions.map((p) => ({
      assetId: p.asset_id,
      isin: p.isin,
      shares: parseShares(p.shares_amount),
      purchasePriceCents: p.purchase_price_cents,
    })),
    ledger: bridgeTransfers(toLedger(transactions)),
    prices,
  };
}

function depotValues(assetId: number, dates: string[], data: DepotData): number[] {
  return depotValuesAt(
    data.positions.filter((p) => p.assetId === assetId),
    data.ledger.filter((t) => t.assetId === assetId),
    data.prices,
    dates,
  );
}

/** Aktueller Kontostand/Wertstand je Asset (Anker + Transaktionen bzw. letzter Wertehistorie-Eintrag). */
export async function getCurrentBalances(
  assets: AssetWithOwners[],
): Promise<Map<number, number>> {
  const [anchors, txs, valuableHistory, depotData] = await Promise.all([
    fetchAnchors(),
    fetchTransactionsLite(),
    fetchValuableHistory(),
    fetchDepotData(),
  ]);
  const txByAsset = groupByAsset(txs);
  const today = todayIso();
  const result = new Map<number, number>();
  for (const asset of assets) {
    if (asset.kind === "account" && asset.account_type === "depot") {
      result.set(asset.id, depotValues(asset.id, [today], depotData)[0]);
    } else if (asset.kind === "account") {
      result.set(asset.id, accountBalanceAt(asset.id, today, anchors, txByAsset));
    } else {
      result.set(asset.id, valuableValueAt(asset.id, today, valuableHistory));
    }
  }
  return result;
}

export interface NetWorthPoint {
  date: string;
  cents: number;
}

/** Ab wann es zu diesen Konten überhaupt Angaben gibt. */
function firstKnownDate(
  assets: AssetWithOwners[],
  anchors: Map<number, AnchorInfo[]>,
  txByAsset: Map<number, TxLite[]>,
  valuableHistory: Map<number, ValueHistoryLite[]>,
  depotData: DepotData,
): string | null {
  const ids = new Set(assets.map((a) => a.id));
  let first: string | null = null;
  const see = (date: string | undefined) => {
    if (date && (first === null || date < first)) first = date;
  };
  for (const id of ids) {
    see(anchors.get(id)?.[0]?.date);
    see(valuableHistory.get(id)?.[0]?.valued_at);
    for (const tx of txByAsset.get(id) ?? []) see(tx.booking_date);
  }
  for (const tx of depotData.ledger) if (ids.has(tx.assetId)) see(tx.date);
  for (const position of depotData.positions) if (ids.has(position.assetId)) see(depotData.prices.get(position.isin)?.[0]?.date);
  return first;
}

/** Verlauf eines Kontos. Ein Depot liefert je Anlageklasse einen eigenen Teil. */
export interface NetWorthPart {
  assetId: number;
  group: WealthGroup | "debt";
  values: number[];
}

/** Vermögensverlauf in seine Teile zerlegt, der letzte Stichtag ist heute. Die Summe aller Teile ist das Netto-Vermögen. */
export async function getNetWorthParts(assets: AssetWithOwners[], period: NetWorthPeriod = "1y"): Promise<{ dates: string[]; parts: NetWorthPart[] }> {
  const [anchors, txs, valuableHistory, depotData, classes] = await Promise.all([
    fetchAnchors(),
    fetchTransactionsLite(),
    fetchValuableHistory(),
    fetchDepotData(),
    (await getDb()).select<{ isin: string; asset_class: AssetClass }[]>("select isin, asset_class from securities"),
  ]);
  const txByAsset = groupByAsset(txs);
  const classOf = new Map(classes.map((c) => [c.isin, c.asset_class]));
  const dates = netWorthDates(period, todayIso(), firstKnownDate(assets, anchors, txByAsset, valuableHistory, depotData));

  const parts = assets.flatMap((asset): NetWorthPart[] => {
    if (asset.kind === "account" && asset.account_type === "depot") {
      const inDepot = [...depotData.positions, ...depotData.ledger].filter((row) => row.assetId === asset.id && row.isin);
      const groups = new Set(inDepot.map((row) => classOf.get(row.isin!) ?? "other"));
      return [...groups].map((group) => {
        const ofClass = (row: { isin: string | null }) => (classOf.get(row.isin ?? "") ?? "other") === group;
        return { assetId: asset.id, group, values: depotValues(asset.id, dates, { ...depotData, positions: depotData.positions.filter(ofClass), ledger: depotData.ledger.filter(ofClass) }) };
      });
    }
    const values = dates.map((date) => (asset.kind === "account" ? accountBalanceAt(asset.id, date, anchors, txByAsset) : valuableValueAt(asset.id, date, valuableHistory)));
    return [{ assetId: asset.id, group: isDebt(asset, values[values.length - 1]) ? "debt" : groupOf(asset), values }];
  });
  return { dates, parts };
}

/** Summe je Stichtag */
export function sumParts(dates: string[], parts: NetWorthPart[]): NetWorthPoint[] {
  return dates.map((date, i) => ({ date, cents: parts.reduce((sum, part) => sum + part.values[i], 0) }));
}

/** Netto-Vermögen im Zeitraum */
export async function getNetWorthSeries(assets: AssetWithOwners[], period: NetWorthPeriod = "1y"): Promise<NetWorthPoint[]> {
  const { dates, parts } = await getNetWorthParts(assets, period);
  return sumParts(dates, parts);
}

export async function getAssetIdsWithAnchor(): Promise<Set<number>> {
  const anchors = await fetchAnchors();
  return new Set(anchors.keys());
}

/** Sparkline-Punkte (kumulierter Kontostand) für ein einzelnes Konto, jüngste zuerst abgeschnitten. */
export async function getAccountSparkline(assetId: number, maxPoints = 15): Promise<number[]> {
  const db = await getDb();
  const anchors = await db.select<{ valued_at: string; value_cents: number }[]>(
    "select valued_at, value_cents from value_history where asset_id = $1 and source = 'anchor' order by valued_at asc, id asc",
    [assetId],
  );
  const txs = await db.select<{ booking_date: string; amount_cents: number }[]>(
    "select booking_date, amount_cents from transactions where asset_id = $1 and is_deleted = 0 order by booking_date asc, id asc",
    [assetId],
  );

  type Event = { date: string; order: number; apply: (running: number) => number; isTx: boolean };
  const events: Event[] = [
    ...anchors.map((a) => ({ date: a.valued_at, order: 0, apply: () => a.value_cents, isTx: false })),
    ...txs.map((t) => ({ date: t.booking_date, order: 1, apply: (running: number) => running + t.amount_cents, isTx: true })),
  ];
  events.sort((a, b) => (a.date === b.date ? a.order - b.order : a.date < b.date ? -1 : 1));

  const points: number[] = [];
  let running = 0;
  for (const event of events) {
    running = event.apply(running);
    if (event.isTx) points.push(running);
  }
  if (points.length === 0) return [];
  return points.slice(-maxPoints);
}
