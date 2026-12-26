import type { DepotTransaction, DepotTransactionType } from "@/db/types";

/**
 * Bestandsrechnung aus Depot-Buchungen. Reine Funktionen, keine Datenbank.
 *
 * Verkäufe werden nach FIFO abgerechnet (zuerst gekaufte Stücke zuerst verkauft), so wie es das
 * deutsche Steuerrecht für Wertpapiere im selben Depot vorsieht.
 */

/** Unterhalb davon gilt ein Bestand als null (Rundungsreste aus Bruchstücken). */
export const SHARE_EPSILON = 1e-6;
const DAY_MS = 86_400_000;

export interface LedgerTx {
  assetId: number;
  date: string;
  type: DepotTransactionType;
  isin: string | null;
  name: string;
  shares: number;
  amountCents: number;
  feeCents: number;
  taxCents: number;
}

export function parseShares(text: string): number {
  const value = Number.parseFloat(text.trim().replace(",", "."));
  return Number.isFinite(value) ? value : 0;
}

/** Bestandsänderung einer Buchung in Stücken (Kauf positiv, Verkauf negativ). */
export function shareDelta(tx: Pick<LedgerTx, "type" | "shares">): number {
  switch (tx.type) {
    case "buy":
    case "transfer_in":
      return tx.shares;
    case "sell":
    case "transfer_out":
      return -tx.shares;
    case "split":
      return tx.shares;
    default:
      return 0;
  }
}

/** Reihenfolge innerhalb eines Tages: Zugänge vor Abgängen, sonst gäbe es scheinbare Leerverkäufe. */
const TYPE_ORDER: Record<DepotTransactionType, number> = {
  split: 0,
  transfer_in: 1,
  buy: 2,
  dividend: 3,
  interest: 3,
  fee: 4,
  tax: 4,
  sell: 5,
  transfer_out: 6,
};

export function toLedger(rows: DepotTransaction[]): LedgerTx[] {
  return sortLedger(
    rows.map((r) => ({
      assetId: r.asset_id,
      date: r.trade_date,
      type: r.type,
      isin: r.isin,
      name: r.name,
      shares: parseShares(r.shares),
      amountCents: r.amount_cents,
      feeCents: r.fee_cents,
      taxCents: r.tax_cents,
    })),
  );
}

export function sortLedger(txs: LedgerTx[]): LedgerTx[] {
  return [...txs].sort((a, b) => (a.date === b.date ? TYPE_ORDER[a.type] - TYPE_ORDER[b.type] : a.date < b.date ? -1 : 1));
}

/** So lange dürfen Stücke bei einem Depotübertrag unterwegs sein. */
const MAX_TRANSIT_DAYS = 30;

/** Ausgang und Eingang desselben Übertrags zwischen zwei eigenen Depots. Nur bei gleicher Stückzahl, alles andere wäre geraten. */
export function pairTransfers(txs: LedgerTx[]): Map<LedgerTx, LedgerTx> {
  const pairs = new Map<LedgerTx, LedgerTx>();
  const taken = new Set<LedgerTx>();
  const incoming = txs.filter((t) => t.type === "transfer_in");
  if (incoming.length === 0) return pairs;
  for (const out of txs) {
    if (out.type !== "transfer_out") continue;
    const distance = (t: LedgerTx) => Math.abs(Date.parse(t.date) - Date.parse(out.date)) / DAY_MS;
    const [match] = incoming
      .filter((t) => !taken.has(t) && t.isin === out.isin && t.assetId !== out.assetId && Math.abs(t.shares - out.shares) < SHARE_EPSILON && distance(t) <= MAX_TRANSIT_DAYS)
      .sort((a, b) => distance(a) - distance(b));
    if (!match) continue;
    taken.add(match);
    pairs.set(out, match);
  }
  return pairs;
}

/** Stücke im Übertrag gehören dir die ganze Zeit. Beide Seiten gelten deshalb ab dem früheren Tag, sonst fiele das Vermögen kurz ab. */
export function bridgeTransfers(txs: LedgerTx[]): LedgerTx[] {
  const dates = new Map<LedgerTx, string>();
  for (const [out, into] of pairTransfers(txs)) {
    const date = out.date < into.date ? out.date : into.date;
    dates.set(out, date).set(into, date);
  }
  return dates.size === 0 ? txs : sortLedger(txs.map((t) => (dates.has(t) ? { ...t, date: dates.get(t)! } : t)));
}

/**
 * Rechnet Stückzahlen vor einem Aktiensplit auf den heutigen Stand um und entfernt die
 * Split-Buchung. Kursanbieter liefern historische Kurse ebenfalls split-bereinigt, sonst passten
 * alte Stückzahl und alter Kurs nicht zusammen.
 */
export function normalizeSplits(txs: LedgerTx[]): LedgerTx[] {
  if (!txs.some((t) => t.type === "split")) return txs;
  const result: LedgerTx[] = [];
  const held = new Map<string, number>();
  for (const tx of sortLedger(txs)) {
    const key = `${tx.assetId}:${tx.isin ?? ""}`;
    const before = held.get(key) ?? 0;
    if (tx.type === "split") {
      const after = before + tx.shares;
      if (before > SHARE_EPSILON && after > SHARE_EPSILON) {
        const ratio = after / before;
        for (const earlier of result) {
          if (`${earlier.assetId}:${earlier.isin ?? ""}` === key) earlier.shares *= ratio;
        }
        held.set(key, after);
      }
      continue;
    }
    held.set(key, before + shareDelta(tx));
    result.push({ ...tx });
  }
  return result;
}

export interface Holding {
  assetId: number;
  isin: string;
  name: string;
  shares: number;
  /** Einstand der noch gehaltenen Stücke inkl. Kaufgebühren */
  costCents: number;
  /** Realisierter Gewinn aus Verkäufen, nach Gebühren und vor Steuern */
  realizedGainCents: number;
  /** Verkauft, ohne dass genug Käufe erfasst sind: die Historie ist unvollständig */
  incomplete: boolean;
}

/** Ein Verkauf mit den Käufen, aus denen die Stücke stammen. */
export interface Trade {
  assetId: number;
  isin: string;
  name: string;
  shares: number;
  firstBuyDate: string;
  sellDate: string;
  /** Nach Stückzahl gewichtete Haltedauer */
  holdingDays: number;
  costCents: number;
  /** Erlös nach Gebühren, vor Steuern */
  proceedsCents: number;
  gainCents: number;
}

export const buildHoldings = (txs: LedgerTx[]): Holding[] => settle(txs).holdings;

/** Abgeschlossene Geschäfte, neueste zuerst. Verkäufe ohne vollständige Kaufhistorie fehlen. */
export const buildTrades = (txs: LedgerTx[]): Trade[] => settle(txs).trades.reverse();

function settle(txs: LedgerTx[]): { holdings: Holding[]; trades: Trade[] } {
  interface Lot {
    date: string;
    shares: number;
    costCents: number;
  }
  const states = new Map<string, { holding: Holding; lots: Lot[] }>();
  const trades: Trade[] = [];
  const ledger = normalizeSplits(bridgeTransfers(sortLedger(txs)));
  const moved = pairTransfers(ledger);
  const arrivals = new Set(moved.values());
  const stateOf = (tx: LedgerTx, isin: string) => {
    const key = `${tx.assetId}:${isin}`;
    const state = states.get(key) ?? {
      holding: { assetId: tx.assetId, isin, name: tx.name || isin, shares: 0, costCents: 0, realizedGainCents: 0, incomplete: false },
      lots: [],
    };
    states.set(key, state);
    if (tx.name) state.holding.name = tx.name;
    return state;
  };

  for (const tx of ledger) {
    if (!tx.isin) continue;
    const state = stateOf(tx, tx.isin);
    // Kommt zusammen mit seinem Ausgang an, siehe unten.
    if (arrivals.has(tx)) continue;

    if (tx.type === "buy" || tx.type === "transfer_in") {
      state.lots.push({ date: tx.date, shares: tx.shares, costCents: Math.abs(tx.amountCents) });
    } else if (tx.type === "sell" || tx.type === "transfer_out") {
      let open = tx.shares;
      let costCents = 0;
      let shareDays = 0;
      const firstBuyDate = state.lots[0]?.date ?? tx.date;
      const used: Lot[] = [];
      while (open > SHARE_EPSILON && state.lots.length > 0) {
        const lot = state.lots[0];
        const shares = Math.min(open, lot.shares);
        const usedCost = lot.costCents * (shares / lot.shares);
        used.push({ date: lot.date, shares, costCents: usedCost });
        costCents += usedCost;
        shareDays += shares * ((Date.parse(tx.date) - Date.parse(lot.date)) / DAY_MS);
        lot.shares -= shares;
        lot.costCents -= usedCost;
        open -= shares;
        if (lot.shares <= SHARE_EPSILON) state.lots.shift();
      }
      const arrival = moved.get(tx);
      if (arrival) {
        // Kaufdatum und Einstand ziehen mit um. Fehlen Käufe, gilt der Wert, den das neue Depot nennt.
        const target = stateOf(arrival, tx.isin);
        if (open > SHARE_EPSILON) target.lots.push({ date: arrival.date, shares: arrival.shares, costCents: Math.abs(arrival.amountCents) });
        else target.lots.push(...used);
        target.lots.sort((a, b) => (a.date < b.date ? -1 : 1));
      }
      if (open > SHARE_EPSILON) {
        // Für die fehlenden Stücke ist kein Kaufpreis bekannt. Ein Gewinn wäre geraten.
        state.holding.incomplete = true;
      } else if (tx.type === "sell") {
        const proceedsCents = tx.amountCents + tx.taxCents;
        state.holding.realizedGainCents += proceedsCents - costCents;
        trades.push({
          assetId: tx.assetId,
          isin: tx.isin,
          name: tx.name || state.holding.name,
          shares: tx.shares,
          firstBuyDate,
          sellDate: tx.date,
          holdingDays: Math.round(shareDays / tx.shares),
          costCents: Math.round(costCents),
          proceedsCents,
          gainCents: Math.round(proceedsCents - costCents),
        });
      }
    }
  }

  const holdings = [...states.values()].map(({ holding, lots }) => ({
    ...holding,
    shares: lots.reduce((sum, l) => sum + l.shares, 0),
    costCents: Math.round(lots.reduce((sum, l) => sum + l.costCents, 0)),
    realizedGainCents: Math.round(holding.realizedGainCents),
  }));
  return { holdings, trades };
}

/** Stückzahl als Text ohne Rundungsreste, für depot_positions.shares_amount. */
export function formatSharesForStorage(shares: number): string {
  return String(Number(shares.toFixed(8)));
}
