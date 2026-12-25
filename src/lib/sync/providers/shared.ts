import { z } from "zod";
import { SyncError } from "../types";

/** Beträge kommen je nach Bank als Zahl oder Text ("-12.34"), immer mit Punkt als Dezimaltrenner. */
export const Amount = z.union([z.string(), z.number()]).transform((value, ctx) => {
  const number = typeof value === "number" ? value : Number(value.trim());
  if (!Number.isFinite(number) || value === "") {
    ctx.addIssue({ code: "custom", message: `kein Betrag: ${value}` });
    return z.NEVER;
  }
  return number;
});

export function toCents(amount: number): number {
  const cents = Math.round(Math.abs(amount) * 100 + 1e-6);
  return amount < 0 && cents !== 0 ? -cents : cents;
}

/** Prüft eine Antwort gegen das erwartete Format, statt mit halben Daten weiterzurechnen. */
export function parseShape<T extends z.ZodType>(schema: T, value: unknown, what: string): z.infer<T> {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  throw new SyncError("unexpected", `${what}: ${issue.path.join(".")} ${issue.message}`);
}

/** Erstes gültiges Datum als yyyy-MM-dd. Banken liefern vereinzelt Unmögliches wie den 30. Februar. */
export function firstValidDate(...values: (string | null | undefined)[]): string | null {
  for (const value of values) {
    const iso = value?.slice(0, 10);
    if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) continue;
    const parsed = new Date(`${iso}T00:00:00Z`);
    if (!Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === iso) return iso;
  }
  return null;
}

export function cleanText(...parts: (string | null | undefined)[]): string | null {
  const text = parts
    .map((p) => p?.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join(" ");
  return text || null;
}

/**
 * Kartenzahlungen tragen bei manchen Banken alle dieselbe Verrechnungs-IBAN. Sie sagt nichts über
 * den Empfänger aus und würde als "eigenes Konto?" vorgeschlagen. Erkennbar an vielen Namen.
 */
export function dropClearingIbans<T extends { counterparty: string; counterpartyIban: string | null }>(rows: T[]): T[] {
  const names = new Map<string, Set<string>>();
  for (const r of rows) {
    if (!r.counterpartyIban) continue;
    const set = names.get(r.counterpartyIban) ?? new Set();
    set.add(r.counterparty.toLowerCase());
    names.set(r.counterpartyIban, set);
  }
  return rows.map((r) => (r.counterpartyIban && names.get(r.counterpartyIban)!.size >= 3 ? { ...r, counterpartyIban: null } : r));
}
