import { useEffect, useState } from "react";
import type { TFunction } from "i18next";
import { COLUMN_ROLE_LABELS, type ColumnRole } from "@/lib/import/bankProfiles";

export interface OptionalColumn {
  key: string;
  label: string;
}

/** Immer verfügbare Spalten, unabhängig vom Bankprofil (keine extra_fields_json-Werte). */
export const CORE_OPTIONAL_COLUMNS: OptionalColumn[] = [
  { key: "asset_name", label: "Konto" },
  { key: "outflow", label: "Ausgang" },
  { key: "inflow", label: "Eingang" },
  { key: "purpose", label: "Verwendungszweck" },
  { key: "merchant", label: "Händler" },
  { key: "contract", label: "Vertrag" },
  { key: "value_date", label: "Wertstellung" },
  { key: "tags", label: "Tags" },
  { key: "external_id", label: "Buchungs-ID" },
];

/**
 * Ermittelt die Vereinigungsmenge aller tatsächlich vorkommenden extra_fields_json-Schlüssel über
 * die übergebenen (aktuell gefilterten) Buchungen – statt einer festen Liste, damit auch Extra-Felder
 * aus Community-Bankvorlagen mit unbekannten Rollen als Spalte anwählbar sind (siehe Import-Architektur v2, 2.2).
 */
export function buildDynamicOptionalColumns(
  transactions: { extra_fields_json: string | null }[] | undefined,
): OptionalColumn[] {
  const keys = new Set<string>();
  for (const t of transactions ?? []) {
    if (!t.extra_fields_json) continue;
    try {
      const obj = JSON.parse(t.extra_fields_json) as Record<string, unknown>;
      for (const k of Object.keys(obj)) keys.add(k);
    } catch {
      // ignorieren, ungültiges JSON
    }
  }
  return [...keys]
    .filter((key) => !CORE_OPTIONAL_COLUMNS.some((column) => column.key === key))
    .sort()
    .map((key) => ({ key, label: COLUMN_ROLE_LABELS[key as ColumnRole] ?? key }));
}

/** Getrennte Beträge wie auf dem Kontoauszug, beide ohne Vorzeichen */
export const AMOUNT_COLUMNS: readonly string[] = ["outflow", "inflow"];

/** Betrag für eine dieser Spalten, `null` bleibt leer. */
export const splitAmount = (cents: number, key: string): number | null => ((key === "outflow" ? cents < 0 : cents > 0) ? Math.abs(cents) : null);

const CORE_LABELS = {
  asset_name: "transaktionen:columns.account",
  outflow: "transaktionen:columns.outflow",
  inflow: "transaktionen:columns.inflow",
  purpose: "transaktionen:columns.purpose",
  merchant: "transaktionen:columns.merchant",
  contract: "transaktionen:columns.contract",
  value_date: "transaktionen:columns.valueDate",
  tags: "transaktionen:columns.tags",
} as const;

/** Bekannte Bankfelder heißen wie im Import, unbekannte aus Community-Vorlagen behalten ihren Namen. */
export function columnLabel(t: TFunction<["transaktionen", "app"]>, column: OptionalColumn): string {
  if (column.key in CORE_LABELS) return t(CORE_LABELS[column.key as keyof typeof CORE_LABELS]);
  return t(`app:import.roles.${column.key as ColumnRole}`, { defaultValue: column.label });
}

const STORAGE_KEY = "thesarium.transactions.visibleColumns.v2";
/** Bis 0.2.2: Dort war anfangs keine Spalte an, auch das Konto nicht. */
const OLD_STORAGE_KEY = "thesarium.transactions.visibleColumns";
const DEFAULT_COLUMNS = ["asset_name"];

function readVisibleColumns(): string[] {
  try {
    const current = localStorage.getItem(STORAGE_KEY);
    if (current) return JSON.parse(current) as string[];
    const old = JSON.parse(localStorage.getItem(OLD_STORAGE_KEY) ?? "[]") as string[];
    return old.length > 0 ? old : DEFAULT_COLUMNS;
  } catch {
    return DEFAULT_COLUMNS;
  }
}

/** Lokale UI-Präferenz (B3b Spalten-Auswahl) – alle optionalen Spalten standardmäßig aus. */
export function useColumnVisibility() {
  const [visible, setVisible] = useState(() => new Set(readVisibleColumns()));

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...visible]));
  }, [visible]);

  function toggle(key: string) {
    setVisible((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  return { visible, toggle };
}
