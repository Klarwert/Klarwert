/** Rechnet aus, was zur gewünschten Aufteilung fehlt. Keine Empfehlung, die Ziele setzt der Nutzer. */

export interface RebalanceInput {
  key: string;
  valueCents: number;
  /** Zielanteil in Basispunkten, 10.000 = 100 % */
  targetBp: number;
}

export interface RebalanceRow extends RebalanceInput {
  /** Anteil heute, 0 bis 1 */
  weight: number;
  /** Kaufen (positiv) oder verkaufen (negativ), um dem Ziel näher zu kommen */
  changeCents: number;
  /** Anteil danach */
  weightAfter: number;
}

export const FULL_BP = 10_000;

/**
 * Ohne Verkäufe geht das neue Geld dorthin, wo am meisten fehlt. Mit Verkäufen wird das Ziel genau
 * erreicht. Die Summe der Änderungen entspricht immer auf den Cent dem neuen Geld.
 */
export function rebalance(items: RebalanceInput[], investCents: number, allowSales: boolean): RebalanceRow[] {
  const total = items.reduce((sum, i) => sum + i.valueCents, 0);
  const after = total + investCents;
  const gaps = items.map((i) => (after * i.targetBp) / FULL_BP - i.valueCents);

  let changes: number[];
  if (allowSales) {
    changes = gaps;
  } else {
    const missing = gaps.map((g) => Math.max(0, g));
    const sum = missing.reduce((a, b) => a + b, 0);
    changes = missing.map((g) => (sum > 0 ? (g / sum) * investCents : 0));
  }

  const rounded = changes.map(Math.round);
  const rest = investCents - rounded.reduce((a, b) => a + b, 0);
  const largest = changes.reduce((best, c, i) => (Math.abs(c) > Math.abs(changes[best]) ? i : best), 0);
  if (rounded.length > 0 && changes[largest] !== 0) rounded[largest] += rest;

  return items.map((item, i) => ({
    ...item,
    weight: total > 0 ? item.valueCents / total : 0,
    changeCents: rounded[i],
    weightAfter: after > 0 ? (item.valueCents + rounded[i]) / after : 0,
  }));
}
