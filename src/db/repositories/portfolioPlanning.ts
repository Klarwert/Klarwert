import { getDb, runInTransaction } from "@/db/client";
import { createDepotTransactions } from "@/db/repositories/depotTransactions";
import type { PortfolioTarget, SavingsPlan, WatchlistEntry } from "@/db/types";
import type { DueExecution } from "@/lib/portfolio/savingsPlan";

// --- Zielaufteilung -------------------------------------------------------------

export async function listTargets(): Promise<PortfolioTarget[]> {
  const db = await getDb();
  return db.select<PortfolioTarget[]>("select * from portfolio_targets order by weight_bp desc, key asc");
}

/** Ersetzt alle Ziele einer Art. Anteile von null werden nicht gespeichert. */
export async function saveTargets(kind: PortfolioTarget["kind"], targets: { key: string; weightBp: number }[]): Promise<void> {
  await runInTransaction(async (db) => {
    await db.execute("delete from portfolio_targets where kind = $1", [kind]);
    for (const t of targets) {
      if (t.weightBp > 0) await db.execute("insert into portfolio_targets (kind, key, weight_bp) values ($1, $2, $3)", [kind, t.key, t.weightBp]);
    }
  });
}

// --- Sparpläne ------------------------------------------------------------------

export type SavingsPlanInput = Omit<SavingsPlan, "id" | "created_at">;

export async function listSavingsPlans(): Promise<SavingsPlan[]> {
  const db = await getDb();
  return db.select<SavingsPlan[]>("select * from savings_plans order by name asc, id asc");
}

export async function createSavingsPlan(plan: SavingsPlanInput): Promise<void> {
  const db = await getDb();
  await db.execute(
    `insert into savings_plans (asset_id, isin, name, amount_cents, fee_cents, interval_months, start_date, booked_until)
     values ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [plan.asset_id, plan.isin, plan.name, plan.amount_cents, plan.fee_cents, plan.interval_months, plan.start_date, plan.booked_until],
  );
}

export async function deleteSavingsPlan(id: number): Promise<void> {
  const db = await getDb();
  await db.execute("delete from savings_plans where id = $1", [id]);
}

/** Trägt fällige Ausführungen als Käufe ein und merkt sich, bis wohin. */
export async function bookExecutions(plan: SavingsPlan, executions: DueExecution[], currency: string): Promise<void> {
  const last = executions[executions.length - 1];
  if (!last) return;
  await createDepotTransactions(
    executions.map((e) => ({
      asset_id: plan.asset_id,
      trade_date: e.date,
      type: "buy",
      isin: plan.isin,
      name: plan.name,
      shares: e.shares,
      amount_cents: e.amountCents,
      fee_cents: e.feeCents,
      tax_cents: 0,
      currency,
      external_id: null,
    })),
    async (db) => {
      await db.execute("update savings_plans set booked_until = $1 where id = $2", [last.scheduled, plan.id]);
    },
  );
}

// --- Merkliste ------------------------------------------------------------------

export async function listWatchlist(): Promise<WatchlistEntry[]> {
  const db = await getDb();
  return db.select<WatchlistEntry[]>("select * from watchlist order by name asc");
}

export async function addToWatchlist(isin: string, name: string): Promise<void> {
  const db = await getDb();
  await db.execute("insert into watchlist (isin, name) values ($1, $2) on conflict (isin) do update set name = excluded.name", [isin, name]);
}

export async function removeFromWatchlist(isin: string): Promise<void> {
  const db = await getDb();
  await db.execute("delete from watchlist where isin = $1", [isin]);
}
