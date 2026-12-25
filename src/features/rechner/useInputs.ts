import { useCallback, useEffect, useState } from "react";
import i18n from "@/i18n";
import { formatAmountInputOnBlur, parseAmountToCentsOrZero, parseTypedNumber } from "@/lib/money";

/** Eingaben bleiben Text, wie sie getippt wurden. Umgerechnet wird erst beim Rechnen. */
export type Inputs = Record<string, string | boolean>;

export interface Calculator<T extends Inputs> {
  values: T;
  set: (change: Partial<T>) => void;
}

const STORAGE_KEY = "klarwert_rechner_persistent_inputs";

function readStored(): Inputs {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
    return typeof stored === "object" && stored !== null ? (stored as Inputs) : {};
  } catch {
    return {};
  }
}

/** Übernimmt nur bekannte Felder mit passendem Typ, damit alte oder fremde Stände nichts kaputt machen. */
export function pickInputs<T extends Inputs>(defaults: T, stored: Inputs): T {
  const known = Object.keys(defaults).filter((key) => typeof stored[key] === typeof defaults[key]);
  return { ...defaults, ...Object.fromEntries(known.map((key) => [key, /Tax(Rate)?$/.test(key) ? currentTaxText(stored[key]) : stored[key]])) };
}

/** Frühere Versionen speicherten den Steuersatz als „26.375“. Im Deutschen wäre das heute eine Tausenderzahl. */
const currentTaxText = (value: string | boolean) => (typeof value === "string" && /^\d{2}\.\d{3}$/.test(value) ? numberText(Number(value)) : value);

/** Vorgabewerte in der Schreibweise der eingestellten Sprache, höchstens zwei Nachkommastellen. */
export const numberText = (value: number): string => String(Math.round(value * 100) / 100).replace(".", i18n.language === "en" ? "." : ",");
export const euroText = (euros: number): string => formatAmountInputOnBlur(numberText(euros));

/** Alle Rechner teilen sich einen Speicher, damit Eingaben beim Wechseln und nach einem Neustart erhalten bleiben. */
export function useInputStore() {
  const [stored, setStored] = useState<Inputs>(readStored);
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
    } catch {
      // Voll oder gesperrt: Die Eingaben gelten dann nur bis zum Schließen.
    }
  }, [stored]);
  const set = useCallback((change: Inputs) => setStored((current) => ({ ...current, ...change })), []);
  return { stored, set };
}

export function bindInputs<T extends Inputs>(defaults: T, store: ReturnType<typeof useInputStore>): Calculator<T> {
  return { values: pickInputs(defaults, store.stored), set: (change) => store.set(change as Inputs) };
}

/** Zahl aus einem Feld, in den angegebenen Grenzen. Leere Felder zählen als null. */
export function toNumber(text: string, min = -100, max = 1000): number {
  try {
    return Math.min(max, Math.max(min, parseTypedNumber(text)));
  } catch {
    return Math.max(min, 0);
  }
}

export const toShare = (text: string, min = -20, max = 100): number => toNumber(text, min, max) / 100;
export const toYears = (text: string, max = 60): number => Math.round(toNumber(text, 1, max));
export const toCents = (text: string): number => Math.max(0, parseAmountToCentsOrZero(text));
