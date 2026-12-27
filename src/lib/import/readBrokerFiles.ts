import { parseDepotCsv, type DepotCsvResult } from "@/lib/import/depotCsv";
import { isAccountHeader } from "@/lib/import/heuristics";
import { parseRawGrid } from "@/lib/import/parseFile";
import { isTradeRepublicExport, parseTradeRepublicCsv } from "@/lib/import/tradeRepublicCsv";
import { FileTooLargeError } from "@/lib/import/workbookLimits";
import type { SyncCashTransaction, SyncDepotTransaction } from "@/lib/sync/types";

export interface BrokerImport {
  depot: SyncDepotTransaction[];
  /** Nur Trade Republic: Buchungen des Verrechnungskontos aus derselben Datei */
  cash: SyncCashTransaction[];
  cashTotalCents: number;
  skipped: DepotCsvResult["skipped"];
  firstDate: string | null;
  lastDate: string | null;
}

export type BrokerFileProblem = "pdf" | "size" | "account" | "unknown";

/** Nennt die Datei und den Grund, die Oberfläche macht daraus einen Satz. */
export class BrokerFileError extends Error {
  constructor(
    readonly filename: string,
    readonly problem: BrokerFileProblem,
  ) {
    super(`${filename}: ${problem}`);
  }
}

const contentKey = (tx: SyncDepotTransaction) => tx.externalId ?? [tx.date, tx.type, tx.isin, tx.shares.toFixed(6), tx.amountCents].join("|");

/**
 * Führt mehrere Dateien zusammen. Zeiträume überschneiden sich, und Portfolio Performance nennt
 * einen Kauf im Depot und im Konto. Innerhalb einer Datei dürfen gleiche Buchungen dagegen
 * mehrfach vorkommen: Es zählt die Datei, in der sie am häufigsten steht.
 */
export function mergeDepotTransactions(files: SyncDepotTransaction[][]): SyncDepotTransaction[] {
  const merged = new Map<string, SyncDepotTransaction[]>();
  for (const file of files) {
    const own = new Map<string, SyncDepotTransaction[]>();
    for (const tx of file) own.set(contentKey(tx), [...(own.get(contentKey(tx)) ?? []), tx]);
    for (const [key, list] of own) if (list.length > (merged.get(key)?.length ?? 0)) merged.set(key, list);
  }
  return [...merged.values()].flat().sort((a, b) => a.date.localeCompare(b.date));
}

/** Liest eine oder mehrere Dateien eines Brokers. Wirft `BrokerFileError`, wenn eine nicht passt. */
export async function readBrokerFiles(files: File[]): Promise<BrokerImport> {
  const depots: SyncDepotTransaction[][] = [];
  const cash = new Map<string, SyncCashTransaction>();
  const skipped: BrokerImport["skipped"] = [];

  for (const file of files) {
    if (/\.pdf$/i.test(file.name)) throw new BrokerFileError(file.name, "pdf");
    const { grid, delimiter } = await parseRawGrid(file).catch((e: unknown) => {
      throw e instanceof FileTooLargeError ? new BrokerFileError(file.name, "size") : e;
    });
    if (delimiter && grid[0] && isTradeRepublicExport(grid[0])) {
      const data = parseTradeRepublicCsv(await file.text());
      depots.push(data.depot);
      for (const tx of data.cash) cash.set(tx.syncId ?? `${tx.bookingDate}|${tx.amountCents}|${tx.counterparty}|${cash.size}`, tx);
      skipped.push(...data.unknown.map((u) => ({ reason: "type" as const, ...u })));
      continue;
    }
    const data = parseDepotCsv(grid);
    if (!data) throw new BrokerFileError(file.name, grid.slice(0, 40).some(isAccountHeader) ? "account" : "unknown");
    depots.push(data.transactions);
    skipped.push(...data.skipped);
  }

  const depot = mergeDepotTransactions(depots);
  const cashList = [...cash.values()];
  const dates = [...depot.map((tx) => tx.date), ...cashList.map((tx) => tx.bookingDate)].sort();
  return {
    depot,
    cash: cashList,
    cashTotalCents: cashList.reduce((sum, tx) => sum + tx.amountCents, 0),
    skipped,
    firstDate: dates[0] ?? null,
    lastDate: dates[dates.length - 1] ?? null,
  };
}
