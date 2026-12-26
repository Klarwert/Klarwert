import { describe, expect, it } from "vitest";
import type { LedgerTx } from "./ledger";
import { findMissingSplits } from "./missingSplits";

const tx = (date: string, type: LedgerTx["type"], shares: number, euros = 0): LedgerTx => ({ assetId: 1, date, type, isin: "A", name: "Aktie", shares, amountCents: -euros * 100, feeCents: 0, taxCents: 0 });
const split = { isin: "A", date: "2024-06-10", ratio: 10, dismissed: false };
/** Kurse sind um den Split bereinigt: 1.000 € von damals stehen als 100 € da. */
const prices = new Map([["A", [{ date: "2024-01-10", cents: 10_000 }, { date: "2024-06-10", cents: 12_000 }]]]);

describe("fehlende Aktiensplits", () => {
  it("meldet einen Split, den die Bank nicht gebucht hat", () => {
    expect(findMissingSplits([tx("2024-01-10", "buy", 3, 3_000)], [split], prices)).toEqual([
      { isin: "A", name: "Aktie", assetId: 1, date: "2024-06-10", ratio: 10, before: 3, after: 30 },
    ]);
  });

  it("schweigt, wenn er gebucht, von der Bank eingerechnet oder als erledigt markiert ist", () => {
    const buy = tx("2024-01-10", "buy", 3, 3_000);
    expect(findMissingSplits([buy, tx("2024-06-12", "split", 27)], [split], prices)).toEqual([]);
    expect(findMissingSplits([buy, tx("2024-06-12", "transfer_in", 27)], [split], prices)).toEqual([]);
    expect(findMissingSplits([tx("2024-01-10", "buy", 30, 3_000)], [split], prices)).toEqual([]);
    expect(findMissingSplits([buy], [{ ...split, dismissed: true }], prices)).toEqual([]);
  });

  it("schweigt, wenn die Bank die alten Stücke aus- und die neuen einbucht", () => {
    const buy = tx("2024-01-10", "buy", 3, 3_000);
    expect(findMissingSplits([buy, tx("2024-06-11", "transfer_out", 3), tx("2024-06-11", "transfer_in", 30)], [split], prices)).toEqual([]);
  });

  describe("bei zwei Splits nacheinander", () => {
    const first = { isin: "A", date: "2021-07-20", ratio: 4, dismissed: false };
    // 800 € vor beiden Splits sind bereinigt 20 €.
    const both = new Map([["A", [{ date: "2021-01-11", cents: 2_000 }, { date: "2024-06-10", cents: 12_000 }]]]);
    const summary = (txs: LedgerTx[]) => findMissingSplits(txs, [split, first], both).map((s) => [s.date, s.before, s.after]);

    it("meldet nur den, den die Bank noch nicht umgerechnet hat", () => {
      const converted = tx("2021-01-11", "buy", 4, 800);
      expect(summary([converted])).toEqual([["2024-06-10", 4, 40]]);
      expect(summary([converted, tx("2024-06-10", "split", 36)])).toEqual([]);
    });

    it("kommt auf denselben Bestand, egal welchen man zuerst einträgt", () => {
      const buy = tx("2021-01-11", "buy", 1, 800);
      expect(summary([buy])).toEqual([["2021-07-20", 1, 4], ["2024-06-10", 4, 40]]);
      expect(summary([buy, tx("2024-06-10", "split", 36)])).toEqual([["2021-07-20", 1, 4]]);
      expect(summary([buy, tx("2021-07-20", "split", 3)])).toEqual([["2024-06-10", 4, 40]]);
    });
  });

  it("schweigt, wenn vor dem Split nichts im Depot lag oder kein Kurs zum Vergleichen da ist", () => {
    expect(findMissingSplits([tx("2024-07-01", "buy", 3, 360)], [split], prices)).toEqual([]);
    expect(findMissingSplits([tx("2024-01-10", "buy", 3, 3_000), tx("2024-02-01", "sell", 3, -3_100)], [split], prices)).toEqual([]);
    expect(findMissingSplits([tx("2024-01-10", "buy", 3, 3_000)], [split], new Map())).toEqual([]);
  });
});
