import { getDb, runInTransaction } from "@/db/client";
import { fetchPriceSeries } from "@/db/repositories/depot";
import { createDepotTransactions, listDepotTransactions } from "@/db/repositories/depotTransactions";
import { listSecurities, listStockSplits } from "@/db/repositories/securities";
import { getSetting } from "@/db/repositories/settings";
import { exposureOf, type Exposure, type ExposureInput, type ExposureKind } from "@/lib/portfolio/exposure";
import type { IndexKey } from "@/lib/portfolio/indexData";
import { toLedger } from "@/lib/portfolio/ledger";
import { findMissingSplits, type MissingSplit } from "@/lib/portfolio/missingSplits";
import type { ReportPosition } from "@/lib/portfolio/report";

/** Region und Branche je Wertpapier. Von Hand Eingetragenes liegt in der Datenbank, der Rest wird hier hergeleitet. */
export async function loadExposures(positions: Pick<ReportPosition, "isin" | "name" | "assetClass">[]): Promise<Map<string, Record<ExposureKind, Exposure>>> {
  const db = await getDb();
  const [securities, rows] = await Promise.all([
    listSecurities(),
    db.select<(ExposureInput["manual"][number] & { isin: string })[]>("select isin, kind, key, weight_bp from security_exposure order by weight_bp desc, key asc"),
  ]);
  return new Map(
    positions.map(({ isin, name, assetClass }) => {
      const security = securities.get(isin);
      const input: ExposureInput = { isin, name, assetClass, sector: security?.sector ?? null, indexKey: security?.index_key ?? null, manual: rows.filter((r) => r.isin === isin) };
      return [isin, { country: exposureOf(input, "country"), sector: exposureOf(input, "sector") }];
    }),
  );
}

/** Speichert die Zuordnung von Hand. Leere Listen und kein Index heißen: Thesarium ordnet wieder selbst zu. */
export async function saveExposure(isin: string, indexKey: IndexKey | null, manual: { kind: ExposureKind; key: string; weight_bp: number }[]): Promise<void> {
  await runInTransaction(async (db) => {
    await db.execute(
      `insert into securities (isin, index_key) values ($1, $2)
       on conflict (isin) do update set index_key = excluded.index_key, updated_at = datetime('now')`,
      [isin, indexKey],
    );
    await db.execute("delete from security_exposure where isin = $1", [isin]);
    for (const { kind, key, weight_bp } of manual) {
      await db.execute("insert into security_exposure (isin, kind, key, weight_bp) values ($1, $2, $3, $4)", [isin, kind, key, weight_bp]);
    }
  });
}

export async function loadMissingSplits(assetIds: number[]): Promise<MissingSplit[]> {
  const splits = await listStockSplits();
  if (splits.length === 0) return [];
  const isins = [...new Set(splits.map((s) => s.isin))];
  const [transactions, prices] = await Promise.all([listDepotTransactions(), fetchPriceSeries(isins)]);
  return findMissingSplits(toLedger(transactions.filter((tx) => assetIds.includes(tx.asset_id))), splits, prices);
}

export async function bookSplit(split: MissingSplit): Promise<void> {
  await createDepotTransactions([
    {
      asset_id: split.assetId,
      trade_date: split.date,
      type: "split",
      isin: split.isin,
      name: split.name,
      shares: split.after - split.before,
      amount_cents: 0,
      fee_cents: 0,
      tax_cents: 0,
      currency: await getSetting("currency"),
      external_id: null,
      note: "",
    },
  ]);
}
