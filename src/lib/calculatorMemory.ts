import { setSetting } from "@/db/repositories/settings";
import type { SettingsMap } from "@/lib/settings/registry";

/**
 * Eingaben der Rechner verraten Einkommen und Vermögen. Deshalb liegen sie in der verschlüsselten Datenbank.
 * Beim Start kommen sie in den Speicher, damit die Felder ohne Warten gefüllt sind.
 */

type Key = "calculator_inputs" | "calculator_scenarios";

/** Bis 0.2.1 lagen sie unverschlüsselt im Speicher der Oberfläche. */
const OLD_KEYS: Record<Key, string> = { calculator_inputs: "thesarium_rechner_persistent_inputs", calculator_scenarios: "thesarium_rechner_scenarios" };

const memory = new Map<Key, string>();

export async function loadCalculatorMemory(settings: Pick<SettingsMap, Key>): Promise<void> {
  for (const key of Object.keys(OLD_KEYS) as Key[]) {
    memory.set(key, settings[key]);
    const old = localStorage.getItem(OLD_KEYS[key]);
    if (old === null) continue;
    if (!settings[key]) {
      await setSetting(key, old);
      memory.set(key, old);
    }
    localStorage.removeItem(OLD_KEYS[key]);
  }
}

export const readCalculator = (key: Key): string => memory.get(key) ?? "";

export function writeCalculator(key: Key, value: string): void {
  if (memory.get(key) === value) return;
  memory.set(key, value);
  // Schlägt das fehl, gelten die Eingaben nur bis zum Schließen.
  void setSetting(key, value).catch(() => undefined);
}
